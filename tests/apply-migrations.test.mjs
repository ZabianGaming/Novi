import assert from "node:assert/strict";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { checksum, destructive, managementQuery, migrate, migrationFiles, projectRef } from "../scripts/apply-migrations.mjs";

const file = (name, sql) => ({ name, sql, checksum: checksum(sql) });

async function database() {
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated;");
  const ran = [];
  const query = async (sql) => { ran.push(sql); return (await pg.exec(sql)).at(-1)?.rows ?? []; };
  return { pg, ran, query };
}

test("pending migrations are applied once, in order, after a baseline", async () => {
  const { pg, query } = await database();
  try {
    const files = [
      file("202601010001_one.sql", "begin; create table public.one (id int); commit;"),
      file("202601010002_two.sql", "begin; create table public.two (id int); commit;"),
      file("202601010003_three.sql", "begin; create table public.three (id int); commit;"),
    ];
    await assert.rejects(migrate({ query, files }), /--baseline/, "nothing is applied before the existing schema is recorded");
    await pg.exec("create table public.one (id int);");
    assert.deepEqual((await migrate({ query, files, mode: "baseline", baseline: "202601010001_one.sql" })).recorded, ["202601010001_one.sql"]);
    assert.deepEqual((await migrate({ query, files, mode: "dry-run" })).pending, ["202601010002_two.sql", "202601010003_three.sql"]);
    assert.equal((await pg.query("select to_regclass('public.two') as t")).rows[0].t, null, "a dry run changes nothing");
    assert.deepEqual((await migrate({ query, files })).appliedNow, ["202601010002_two.sql", "202601010003_three.sql"]);
    assert.deepEqual((await migrate({ query, files })).appliedNow, [], "a second run does nothing");
    const edited = [files[0], files[1], file("202601010003_three.sql", "-- edited\n" + files[2].sql)];
    assert.deepEqual((await migrate({ query, files: edited, mode: "status" })).changed, ["202601010003_three.sql"]);
    const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name = 'novi_schema_migrations' and grantee in ('anon','authenticated')");
    assert.equal(grants.rows.length, 0, "the tracking table is private");
  } finally { await pg.close(); }
});

test("a failing migration stops the run and is not recorded", async () => {
  const { pg, query } = await database();
  try {
    const files = [file("202601010001_base.sql", "select 1;"), file("202601010002_bad.sql", "begin; create table public.half (id int); select missing_column from public.half; commit;"), file("202601010003_later.sql", "create table public.later (id int);")];
    await migrate({ query, files, mode: "baseline", baseline: "202601010001_base.sql" });
    await assert.rejects(migrate({ query, files }), /202601010002_bad\.sql failed and was not recorded/);
    await pg.exec("rollback;").catch(() => {});
    assert.equal((await pg.query("select to_regclass('public.later') as t")).rows[0].t, null, "later files wait");
    assert.equal((await pg.query("select count(*)::int as n from public.novi_schema_migrations")).rows[0].n, 1);
  } finally { await pg.close(); }
});

test("destructive or out-of-order migrations need the owner", async () => {
  const { pg, query } = await database();
  try {
    const base = file("202601010002_base.sql", "select 1;");
    await migrate({ query, files: [base], mode: "baseline", baseline: base.name });
    await assert.rejects(migrate({ query, files: [base, file("202601010003_drop.sql", "drop table public.x;")] }), /owner's approval/);
    await assert.rejects(migrate({ query, files: [file("202601010001_early.sql", "select 1;"), base] }), /rename them/);
    assert.equal(destructive("alter table public.x drop column y;"), true);
    assert.equal(destructive("truncate public.x;"), true);
    assert.equal(destructive("-- drop table nothing\ncreate or replace function f() returns int language sql as 'select 1';"), false);
    assert.equal(destructive("create index if not exists i on public.x (a);"), false);
  } finally { await pg.close(); }
});

test("the runner talks to the Management API for the configured project only", async () => {
  assert.equal(projectRef("https://abcdefghijklmnopqrst.supabase.co"), "abcdefghijklmnopqrst");
  assert.throws(() => projectRef("http://localhost:54321"), /hosted project URL/);
  assert.throws(() => managementQuery({ ref: "abcdefghijklmnopqrst", token: "" }), /SUPABASE_ACCESS_TOKEN/);
  const calls = [];
  const query = managementQuery({ ref: "abcdefghijklmnopqrst", token: "t", fetch: async (url, init) => { calls.push([url, init]); return new Response("[{\"a\":1}]", { status: 200 }); } });
  assert.deepEqual(await query("select 1"), [{ a: 1 }]);
  assert.equal(calls[0][0], "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query");
  assert.equal(calls[0][1].headers.authorization, "Bearer t");
  assert.deepEqual(JSON.parse(calls[0][1].body), { query: "select 1" });
  const failing = managementQuery({ ref: "abcdefghijklmnopqrst", token: "t", fetch: async () => new Response("{\"message\":\"syntax error\"}", { status: 400 }) });
  await assert.rejects(failing("bad"), /\(400\): syntax error/);
  const files = await migrationFiles();
  assert.ok(files.length > 50 && files.every((entry, index) => index === 0 || files[index - 1].name < entry.name));
});
