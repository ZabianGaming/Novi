import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

test("server configuration migration isolates settings and restricts cloud access", async (t) => {
  const db = freshPGlite();
  const migration = await readFile(new URL("../supabase/migrations/202610170001_server_configuration.sql", import.meta.url), "utf8");
  const role = async (name) => { await db.exec("reset role"); await db.exec(`set role ${name}`); };
  const write = (server, values, removed = []) => db.query("select public.novi_write_server_configuration($1,$2::jsonb,$3::text[])", [server, JSON.stringify(values), removed]);
  const read = () => db.query("select server_id,key,value,updated_at from public.novi_server_configuration order by server_id,key");
  const importRows = async (records) => (await db.query("select public.novi_import_server_configuration($1,$2::jsonb) as inserted", ["home", JSON.stringify(records)])).rows[0].inserted;
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await db.exec(migration);
    await db.exec(migration);
    await role("service_role");
    await t.test("writes, deletions, and conflicts stay within the selected server", async () => {
      await write("home", { "runtime.TORBOX_API_KEY": "encrypted-home", library_concurrency: "2" });
      await write("away", { "runtime.TORBOX_API_KEY": "encrypted-away" });
      await write("home", { "runtime.TORBOX_API_KEY": "updated", library_concurrency: "3" }, ["library_concurrency"]);
      assert.deepEqual((await read()).rows.map(({ server_id, value }) => [server_id, value]), [["away", "encrypted-away"], ["home", "updated"]]);
    });
    await t.test("invalid records and removal keys roll back the entire operation", async () => {
      for (const key of ["runtime.SUPABASE_SECRET_KEY", "runtime.SUPABASE_URL", "runtime.SUPABASE_PUBLISHABLE_KEY", "runtime.NOVI_SERVER_ID", "runtime.NOVI_OWNER_EMAIL", "network.server-id", "architecture.backfill.cursor"]) {
        await assert.rejects(write("home", { [key]: "forbidden" }), /Invalid configuration/);
      }
      await assert.rejects(write("home", { "runtime.TORBOX_API_KEY": "changed" }, [null]), /Invalid configuration/);
      await assert.rejects(write("home", { "runtime.TORBOX_API_KEY": 123 }), /Invalid configuration/);
      await assert.rejects(write("home", { "runtime.TORBOX_API_KEY": "x".repeat(16385) }), /Invalid configuration/);
      await assert.rejects(write("bad id", {}), /Invalid server/);
      await assert.rejects(write("home", {}, Array(101).fill("library_layout")), /Maximum 100/);
      assert.equal((await read()).rows.find((row) => row.server_id === "home").value, "updated");
    });
    await t.test("imports preserve timestamps, never overwrite cloud values, and roll back malformed batches", async () => {
      const stamp = "2026-10-01T10:00:00.000Z";
      const records = [{ key: "runtime.TORBOX_API_KEY", value: "old-local", updated_at: stamp }, { key: "library_layout", value: "flat", updated_at: stamp }];
      assert.equal(await importRows(records), 1);
      assert.equal(await importRows(records), 0);
      const rows = (await read()).rows;
      assert.equal(rows.find((row) => row.server_id === "home" && row.key === "runtime.TORBOX_API_KEY").value, "updated");
      assert.equal(new Date(rows.find((row) => row.key === "library_layout").updated_at).toISOString(), stamp);
      await assert.rejects(importRows([{ key: "library_concurrency", value: "5", updated_at: stamp }, { key: "library_staging_path", value: "x", updated_at: "invalid" }]), /invalid input syntax/);
      assert.equal((await read()).rows.some((row) => row.key === "library_concurrency"), false);
    });
    await t.test("browser roles cannot read or mutate settings or invoke RPCs", async () => {
      for (const name of ["anon", "authenticated"]) {
        await role(name);
        await assert.rejects(read(), /permission denied/);
        await assert.rejects(write("home", {}), /permission denied/);
        await assert.rejects(importRows([]), /permission denied/);
        await assert.rejects(db.query("delete from public.novi_server_configuration"), /permission denied/);
      }
      await role("service_role");
      assert.equal((await read()).rows.length, 3);
    });
  } finally { await db.close(); }
});
