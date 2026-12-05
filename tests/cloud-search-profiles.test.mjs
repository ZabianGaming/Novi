import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { assignSearchProfile, listProfileAssignments, listSearchProfiles, resolveSearchProfile, SearchProfileError, updateSearchProfiles } from "../modules/profiles/search-profiles.ts";
import { PolicyStorageError } from "../modules/settings/cloud-policy-store.ts";

test("search profile authority is atomic, server scoped and service-only", async (t) => {
 const keys = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
 const originals = Object.fromEntries(keys.map(key => [key, process.env[key]]));
 const originalFetch = globalThis.fetch; const runtime = globalThis.__NOVI_RUNTIME_BINDINGS__;
 Object.assign(process.env, { SUPABASE_URL: "https://policies.example.test", SUPABASE_SECRET_KEY: "service-test-key", NOVI_SERVER_ID: "home" });
 const local = { prepare() { throw Error("Unexpected SQLite policy read"); }, batch() { throw Error("Unexpected SQLite policy write"); } };
 globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: local };
 const pg = freshPGlite(); let failCloud = false;
 const scalar = async (sql, args = []) => (await pg.query(sql, args)).rows[0]?.value;
 const call = async (name, body) => {
  assert.match(name, /^novi_(?:list_search_profiles|update_search_profiles|list_search_assignments|assign_search_profile|resolve_search_profile|list_retention_policies|set_retention_policy)$/);
  const entries = Object.entries(body);
  const params = entries.map(([key], i) => { assert.match(key, /^p_[a-z_]+$/); return `${key} => $${i + 1}`; }).join(",");
  return scalar(`select public.${name}(${params}) as value`, entries.map(([, value]) => value !== null && typeof value === "object" ? JSON.stringify(value) : value));
 };
 try {
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  const migration = await readFile(new URL("../supabase/migrations/202610170008_search_retention_policies.sql", import.meta.url), "utf8");
  await pg.exec(migration); await pg.exec(migration);
  await pg.exec("set role service_role");
  globalThis.fetch = async (input, init) => {
   const request = new Request(input, init); const url = new URL(request.url);
   assert.equal(url.origin, "https://policies.example.test"); assert.equal(request.headers.get("apikey"), "service-test-key");
   assert.ok(url.pathname.includes("/rpc/"));
   if (failCloud) return Response.json({ message: "private upstream credentials" }, { status: 500 });
   try { return Response.json(await call(url.pathname.split("/").at(-1), await request.json())); }
   catch (error) { return Response.json({ message: error.message }, { status: 400 }); }
  };
  await t.test("insert-only import and shared seeding preserve effective weights and versions", async () => {
   const imported = [{ id: "compact", name: "Compact", quality: 35, efficientSize: 80, version: 2, builtIn: true }];
   assert.equal(await scalar("select novi_import_search_profiles('home',$1::jsonb) as value", [JSON.stringify(imported)]), 1);
   const profiles = await listSearchProfiles(local);
   assert.deepEqual(profiles.map(p => [p.id,p.quality,p.efficientSize,p.version]), [["compact",35,80,2],["balanced",70,60,1],["cinema",95,25,1]]);
   assert.equal(await scalar("select novi_import_search_profiles('home',$1::jsonb) as value", [JSON.stringify([{ ...imported[0], quality: 99 }])]), 0);
   assert.equal((await listSearchProfiles(null))[0].quality, 35);
   assert.equal((await resolveSearchProfile(null)).id, "balanced");
   assert.deepEqual(await updateSearchProfiles(null, []), await listSearchProfiles(null));
  });
  await t.test("atomic profile batches reject missing, duplicate, out-of-range and nonfinite inputs", async () => {
   const before = await listSearchProfiles(null);
   for (const bad of [
    [{ id: "compact",quality: 12,efficientSize: 30 },{ id: "missing",quality: 2,efficientSize: 2 }],
    [{ id: "compact",quality: 12,efficientSize: 30 },{ id: "balanced",quality: NaN,efficientSize: 2 }],
    [{ id: "compact",quality: Infinity,efficientSize: 30 }],
    [{ id: "compact",quality: -1,efficientSize: 30 }],
    [{ id: "compact",quality: 1,efficientSize: 101 }],
    [{ id: "compact",quality: 1,efficientSize: 30 },{ id: "compact",quality: 2,efficientSize: 2 }],
   ]) {
    await assert.rejects(updateSearchProfiles(local, bad), error => error instanceof SearchProfileError && error.status === (bad.some(change => change.id === "missing") ? 404 : 400));
    assert.deepEqual(await listSearchProfiles(null), before);
   }
   const after = await updateSearchProfiles(null, [{ id: "compact",quality: 40,efficientSize: 75 },{ id: "balanced",quality: 50,efficientSize: 60 }]);
   assert.deepEqual(after.map(p => p.version), [3,2,1]);
  });
  await t.test("legacy account assignment and profile references cannot cross servers", async () => {
   await assignSearchProfile(null,"alice","compact");
   assert.equal((await resolveSearchProfile(local,"alice")).id,"compact");
   assert.equal((await resolveSearchProfile(local,"bob")).id,"balanced");
   assert.deepEqual(await listProfileAssignments(local),[{userId:"alice",profileId:"compact"}]);
   process.env.NOVI_SERVER_ID = "away";
   assert.equal((await resolveSearchProfile(null,"alice")).id,"balanced");
   assert.equal((await listSearchProfiles(null))[0].quality,45);
   assert.deepEqual(await listProfileAssignments(null),[]);
   await assignSearchProfile(null,"alice","cinema");
   await pg.exec("insert into novi_search_profiles(server_id,id,name,quality,efficient_size) values('home','only-home','Only',1,2)");
   await assert.rejects(assignSearchProfile(null,"alice","only-home"),error => error instanceof SearchProfileError && error.status === 404);
   assert.equal((await resolveSearchProfile(null,"alice")).id,"cinema");
   await assert.rejects(assignSearchProfile(null," ","compact"),error => error instanceof SearchProfileError && error.status === 400);
   process.env.NOVI_SERVER_ID = "home";
   assert.equal((await resolveSearchProfile(null,"alice")).id,"compact");
  });
  await t.test("browser roles cannot access policy tables or RPCs", async () => {
   for (const role of ["anon","authenticated"]) {
    await pg.exec(`reset role; set role ${role}`);
    for(const table of ["novi_search_profiles","novi_user_search_profiles","novi_retention_policies"]) {
     await assert.rejects(pg.query(`select * from ${table}`),/permission denied/);
     await assert.rejects(pg.query(`delete from ${table}`),/permission denied/);
    }
    for(const sql of ["select novi_seed_search_profiles('home')","select novi_list_search_profiles('home')","select novi_update_search_profiles('home','[]')","select novi_list_search_assignments('home')","select novi_assign_search_profile('home','alice','compact')","select novi_resolve_search_profile('home','alice')","select novi_list_retention_policies('home')","select novi_set_retention_policy('home','{}','alice')","select novi_import_search_profiles('home','[]')","select novi_import_retention_policies('home','[]','alice')"])
     await assert.rejects(pg.query(sql),/permission denied/);
   }
   await pg.exec("reset role; set role service_role");
  });
  await t.test("a Supabase outage never falls back to SQLite or default weights", async () => {
   failCloud = true;
   const operations = [()=>listSearchProfiles(local),()=>resolveSearchProfile(local,"alice"),()=>listProfileAssignments(local),()=>updateSearchProfiles(local,[]),()=>assignSearchProfile(local,"alice","balanced")];
   for(const operation of operations) await assert.rejects(operation(),error=>error instanceof PolicyStorageError && error.status===503 && error.code==="policy_storage_unavailable" && !error.message.includes("private"));
   failCloud = false;
   delete process.env.SUPABASE_SECRET_KEY;
   assert.deepEqual((await listSearchProfiles(local)).map(p => [p.id,p.version]),[["compact",1],["balanced",1],["cinema",1]],"without a server store (tests) the built-ins apply");
   assert.equal((await resolveSearchProfile(local,"alice")).id,"balanced");
   assert.deepEqual(await listProfileAssignments(local),[]);
   await assert.rejects(updateSearchProfiles(local,[]),error=>error instanceof SearchProfileError && error.status===503);
   await assert.rejects(assignSearchProfile(local,"alice","balanced"),error=>error instanceof SearchProfileError && error.status===503);
  });
 } finally {
  globalThis.fetch = originalFetch; globalThis.__NOVI_RUNTIME_BINDINGS__ = runtime;
  for(const key of keys) if(originals[key]===undefined) delete process.env[key]; else process.env[key]=originals[key];
  await pg.close();
 }
});
