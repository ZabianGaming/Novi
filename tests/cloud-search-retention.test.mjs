import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { assignSearchProfile, listProfileAssignments, listSearchProfiles, resolveSearchProfile, SearchProfileError, updateSearchProfiles } from "../modules/profiles/search-profiles.ts";
import { listKeptRetentionPolicies, listRetentionPolicies, resolveRetention, RetentionError, setRetentionPolicy } from "../modules/library/retention.ts";
import { PolicyStorageError } from "../modules/settings/cloud-policy-store.ts";
import { createLocalD1 } from "../services/local-d1.mjs";

const title = { tvdbId: 9, mediaType: "series", scope: "title", seasonNumber: null, keep: true, title: "Show", year: null, imdbId: null, isAnime: false, episodeMap: [] };

test("cloud search and retention policy authority is atomic, server scoped and service-only", async (t) => {
 const keys = ["NOVI_POLICY_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
 const originals = Object.fromEntries(keys.map(key => [key, process.env[key]]));
 const originalFetch = globalThis.fetch; const runtime = globalThis.__NOVI_RUNTIME_BINDINGS__;
 Object.assign(process.env, { NOVI_POLICY_STORE: "supabase", SUPABASE_URL: "https://policies.example.test", SUPABASE_SECRET_KEY: "service-test-key", NOVI_SERVER_ID: "home" });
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
  await t.test("title NULL uniqueness, specials and season overrides survive cloud roundtrips", async () => {
   const first = await setRetentionPolicy(title,"alice");
   const changed = await setRetentionPolicy({...title,title:"Renamed",keep:false},"alice");
   assert.equal(first.id,changed.id);
   const season = await setRetentionPolicy({...title,scope:"season",seasonNumber:0,episodeMap:[{episodeNumber:1,absoluteNumber:12}]},"alice");
   const policies = await listRetentionPolicies(9,"series");
   assert.equal(policies.length,2);
   assert.equal(policies.find(p=>p.scope==="title").keep,false);
   assert.deepEqual(policies.find(p=>p.scope==="season").episodeMap,[{episodeNumber:1,absoluteNumber:12}]);
   assert.equal(resolveRetention(policies,{seasonNumber:0},"none"),true);
   assert.equal(resolveRetention(policies,{seasonNumber:1},"all"),false);
   assert.deepEqual(await listKeptRetentionPolicies(local),[season]);
   globalThis.__NOVI_RUNTIME_BINDINGS__ = {};
   assert.equal((await listRetentionPolicies(9,"series")).length,2);
   assert.equal((await setRetentionPolicy({...title,tvdbId:10},"alice")).tvdbId,10);
   process.env.NOVI_SERVER_ID = "away";
   assert.deepEqual(await listRetentionPolicies(9,"series"),[]);
   assert.deepEqual(await listKeptRetentionPolicies(),[]);
   process.env.NOVI_SERVER_ID = "home";
  });
  await t.test("retention validation and insert-only import fail atomically", async () => {
   for(const invalid of [
    {...title,scope:"season",seasonNumber:null}, {...title,scope:"title",seasonNumber:0},
    {...title,mediaType:"movie",scope:"season",seasonNumber:1}, {...title,title:"x".repeat(241)},
    {...title,tvdbId:1.5}, {...title,scope:"season",seasonNumber:-1},
    {...title,episodeMap:[{episodeNumber:1,absoluteNumber:NaN}]}, {...title,keep:1},
   ]) await assert.rejects(setRetentionPolicy(invalid,"alice"),error => error instanceof RetentionError && error.status === 400);
   const before = await listRetentionPolicies(9,"series");
   await assert.rejects(pg.query("select novi_import_retention_policies('home',$1::jsonb,'alice')",[JSON.stringify([{...title,tvdbId:99},{...title,keep:null}])]));
   assert.deepEqual(await listRetentionPolicies(99,"series"),[]);
   await pg.query("select novi_import_retention_policies('home',$1::jsonb,'alice')",[JSON.stringify([title])]);
   assert.deepEqual(await listRetentionPolicies(9,"series"),before);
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
  await t.test("cloud outage or invalid configuration never falls back to SQLite or default weights", async () => {
   failCloud = true;
   const operations = [()=>listSearchProfiles(local),()=>resolveSearchProfile(local,"alice"),()=>listProfileAssignments(local),()=>updateSearchProfiles(local,[]),()=>assignSearchProfile(local,"alice","balanced"),()=>listRetentionPolicies(9,"series"),()=>listKeptRetentionPolicies(local),()=>setRetentionPolicy(title,"alice")];
   for(const operation of operations) await assert.rejects(operation(),error=>error instanceof PolicyStorageError && error.status===503 && error.code==="policy_storage_unavailable" && !error.message.includes("private"));
   failCloud = false;
   delete process.env.SUPABASE_SECRET_KEY;
   for(const operation of operations) await assert.rejects(operation(),PolicyStorageError);
   process.env.NOVI_POLICY_STORE="typo";
   await assert.rejects(listSearchProfiles(local),PolicyStorageError);
  });
 } finally {
  globalThis.fetch = originalFetch; globalThis.__NOVI_RUNTIME_BINDINGS__ = runtime;
  for(const key of keys) if(originals[key]===undefined) delete process.env[key]; else process.env[key]=originals[key];
  await pg.close();
 }
});

test("local policy mode retains SQLite conversion and default behavior", async () => {
 const originalMode = process.env.NOVI_POLICY_STORE; const runtime = globalThis.__NOVI_RUNTIME_BINDINGS__;
 const database = createLocalD1(":memory:");
 process.env.NOVI_POLICY_STORE = "local"; globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
 try {
  assert.deepEqual((await listSearchProfiles(null)).map(p => p.id),["compact","balanced","cinema"]);
  assert.equal((await resolveSearchProfile(null)).id,"balanced");
  await updateSearchProfiles(database,[{id:"compact",quality:31,efficientSize:83}]);
  await assignSearchProfile(database,"legacy-user","compact");
  assert.equal((await resolveSearchProfile(database,"legacy-user")).quality,31);
  const stored = await setRetentionPolicy({...title,isAnime:true,episodeMap:[{episodeNumber:1,absoluteNumber:9}]},"legacy-user");
  assert.equal(stored.keep,true); assert.equal(stored.isAnime,true); assert.equal(stored.seasonNumber,null);
  assert.deepEqual(stored.episodeMap,[{episodeNumber:1,absoluteNumber:9}]);
  const season = await setRetentionPolicy({...title,scope:"season",seasonNumber:0,keep:false},"legacy-user");
  assert.equal(season.keep,false); assert.equal(season.isAnime,false); assert.equal(season.seasonNumber,0);
  assert.deepEqual(await listKeptRetentionPolicies(database),[stored]);
  await database.prepare("UPDATE retention_policies SET episode_map = 'malformed' WHERE id = ?").bind(stored.id).run();
  assert.deepEqual((await listKeptRetentionPolicies(database))[0].episodeMap,[]);
  globalThis.__NOVI_RUNTIME_BINDINGS__ = {};
  assert.deepEqual(await listKeptRetentionPolicies(),[]);
  assert.deepEqual(await listRetentionPolicies(9,"series"),[]);
 } finally {
  database.close(); globalThis.__NOVI_RUNTIME_BINDINGS__ = runtime;
  if(originalMode===undefined) delete process.env.NOVI_POLICY_STORE; else process.env.NOVI_POLICY_STORE=originalMode;
 }
});
