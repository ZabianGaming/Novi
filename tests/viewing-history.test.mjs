import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile as readAsync } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { freshPGlite } from "./fixtures/pglite.mjs";
import * as httpProblem from "../modules/http/problem.ts";

const alice = "11111111-1111-4111-8111-111111111111", bob = "22222222-2222-4222-8222-222222222222";
const stamp = "2026-10-17T12:00:00.123456Z";
const item = (extra = {}) => ({ viewingId: crypto.randomUUID(), mediaKey: "movie:123", mediaType: "movie", mediaId: "123", metadata: { name: "Example" }, origin: "playback", firstObservedAt: stamp, lastObservedAt: stamp, completed: false, ...extra });

test("R11-R13 history schema, account isolation, independent preservation and keyset pagination", async t => {
  const db = freshPGlite();
  const user = async id => { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id || ""]); await db.exec(`set role ${id ? "authenticated" : "anon"}`); };
  const save = rows => db.query("select novi_record_viewings($1::jsonb)", [JSON.stringify(rows)]);
  const page = async (at = null, id = null, key = null, limit = 100) => (await db.query("select novi_viewing_history_page($1,$2,$3,$4) as rows", [limit,at,id,key])).rows[0].rows;
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
      create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated,anon; grant execute on function auth.uid() to authenticated,anon;`);
    await db.query("insert into auth.users values($1),($2)", [alice,bob]);
    for (const name of ["202610130001_personal_data.sql","202610180022_viewing_history.sql","202610180023_viewing_history_recording.sql","202610180022_viewing_history.sql","202610180023_viewing_history_recording.sql"])
      await db.exec(await readAsync(new URL(`../supabase/migrations/${name}`,import.meta.url),"utf8"));
    await user(alice);
    await t.test("retries/handoffs merge one identity, completion never regresses and repeat watches stay distinct", async () => {
      const first = item(); await save([first]); await save([first]);
      await save([{ ...first, lastObservedAt: "2026-10-17T13:00:00Z", completed: true }]);
      await save([{ ...first, firstObservedAt: "2026-10-16T12:00:00Z" }]);
      const rows = await page(); assert.equal(rows.length,1); assert.equal(rows[0].completed,true);
      assert.equal(Date.parse(rows[0].first_observed_at),Date.parse("2026-10-16T12:00:00Z"));
      await save([item()]); assert.equal((await page()).length,2);
      await assert.rejects(() => save([{...first,mediaKey:"movie:456",mediaId:"456"}]),/Conflicting viewing identity/);
      const other = item({viewingId:first.viewingId}); await user(bob); await save([other]); assert.equal((await page()).length,1);
      await user(alice); assert.equal((await page()).length,2);
    });
    await t.test("rejects resume/URL metadata, invalid identities/dates, impersonation, oversized and mixed invalid batches atomically", async () => {
      for (const bad of [item({positionSeconds:10}),item({user_id:bob}),item({metadata:{name:"Example",playbackHref:"https://private"}}),
        item({mediaKey:"movie:456"}),item({metadata:{name:"Example",seasonNumber:"1"}}),item({firstObservedAt:"infinity"}),item({lastObservedAt:"2999-01-01"}),item({viewingId:"bad"})])
        await assert.rejects(() => save([bad]));
      await assert.rejects(() => save(Array.from({length:101},()=>item())));
      const before=(await page()).length; await assert.rejects(() => save([item(),item({metadata:{name:""}})])); assert.equal((await page()).length,before);
      await assert.rejects(() => db.exec("insert into novi_viewing_history values(null,null,null,null,null,null,null,null,null,false,now())"),error=>error.code==="42501");
    });
    await t.test("history has no progress/session dependencies and survives removal of resume snapshots", async () => {
      const progress={key:"movie:123",tvdbId:123,mediaType:"movie",name:"Example",positionSeconds:75,durationSeconds:100,completed:false,watchedAt:stamp};
      await db.query("select novi_save_progress($1,'{}')",[JSON.stringify([progress])]);
      await db.query("select novi_save_progress('[]',array['movie:123'])"); assert.equal((await page()).length,2);
      const columns=(await db.query("select column_name from information_schema.columns where table_name='novi_viewing_history'")).rows.map(row=>row.column_name);
      assert.equal(columns.some(name=>/position|duration|session|url/.test(name)),false);
      await db.exec("reset role"); const fks=(await db.query("select confrelid::regclass::text as parent from pg_constraint where conrelid='novi_viewing_history'::regclass and contype='f'")).rows;
      assert.deepEqual(fks.map(row=>row.parent),["auth.users"]); await user(alice);
    });
    await t.test("pages through more than 500 dated repeats with tie breakers and retains old access after new inserts", async () => {
      for (let offset=0;offset<650;offset+=100) await save(Array.from({length:Math.min(100,650-offset)},()=>item({mediaKey:"movie:999",mediaId:"999"})));
      let rows=await page(null,null,"movie:999",100); const ids=new Set(rows.map(row=>row.viewing_id));
      await save([item({mediaKey:"movie:999",mediaId:"999",firstObservedAt:"2026-10-18T00:00:00Z",lastObservedAt:"2026-10-18T00:00:00Z"})]);
      while(rows.length===100){const last=rows.at(-1);rows=await page(last.last_observed_at,last.viewing_id,"movie:999",100);for(const row of rows){assert.equal(ids.has(row.viewing_id),false);ids.add(row.viewing_id)}}
      assert.equal(ids.size,650); assert.equal(Date.parse((await page(null,null,"movie:999",1))[0].last_observed_at),Date.parse("2026-10-18T00:00:00Z"));
      await assert.rejects(() => page(stamp,null)); await assert.rejects(() => page(null,null,null,102));
      await user(bob); assert.equal((await page(null,null,"movie:999")).length,0); await user(alice);
    });
    await t.test("anonymous and service identities cannot record/read history; account deletion remains authoritative", async () => {
      await user(null); for(const action of [()=>save([item()]),()=>page(),()=>db.exec("select * from novi_viewing_history")])await assert.rejects(action,error=>error.code==="42501");
      await db.exec("reset role; set role service_role"); await assert.rejects(()=>page(),error=>error.code==="42501");
      await db.exec("reset role"); await db.query("delete from auth.users where id=$1",[bob]); await user(alice);
      assert.equal((await page()).length,100);
    });
  } finally {await db.close()}
});

test("viewing API validates account/cursor and preserves timestamp precision without exposing arbitrary payloads", async () => {
  const source=readFileSync(new URL("../modules/playback/viewing-history.ts",import.meta.url),"utf8");
  const context={exports:{},Buffer,Date,require(name){ if (name === "@/modules/http/problem") return httpProblem;if(name==="node:buffer")return {Buffer};if(name==="../accounts/personal-data-cloud")return {checked:r=>r.data,clientFor:async()=>({rpc:async()=>({data:[]})})};throw new Error(name)}};
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  const {validViewingRecord,decodeHistoryCursor}=context.exports; assert.equal(validViewingRecord(item()),true);assert.equal(validViewingRecord(item({positionSeconds:1})),false);
  const cursor=Buffer.from(JSON.stringify({at:stamp,id:crypto.randomUUID()})).toString("base64url");assert.equal(decodeHistoryCursor(cursor).at,stamp);
  for(const invalid of ["!","x".repeat(301),Buffer.from('{"at":"infinity","id":"bad"}').toString("base64url")])assert.throws(()=>decodeHistoryCursor(invalid));
  let actor=null,calls=0;
  const api={exports:{},Response,URL,require(name){ if (name === "@/modules/http/problem") return httpProblem;if(name.includes("supabase-server"))return {getNoviUser:async()=>actor};if(name.includes("personal-data-error"))return {personalDataProblem:()=>Response.json({error:"unavailable"},{status:503})};if(name.includes("viewing-history"))return {...context.exports,listViewingHistory:async()=>{calls++;return {items:[],nextCursor:null,userId:actor.id}},saveViewingHistory:async()=>{calls++}};throw new Error(name)}};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/viewing-history/route.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,api);
  const get=query=>api.exports.GET(new Request(`https://novi.test/api/v1/viewing-history?${query}`));
  assert.equal((await get("")).status,401);actor={id:alice};assert.equal((await get(`expectedUserId=${bob}`)).status,409);
  for(const query of ["limit=101","cursor=invalid","key=bad","user_id=other"])assert.equal((await get(`expectedUserId=${alice}&${query}`)).status,400);
  const response=await get(`expectedUserId=${alice}`);assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"private, no-store");
  const post=body=>api.exports.POST(new Request("https://novi.test/api/v1/viewing-history",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}));
  assert.equal((await post({expectedUserId:bob,items:[item()]})).status,409);assert.equal((await post({expectedUserId:alice,items:[item({metadata:{name:"x",positionSeconds:5}})]})).status,400);
  assert.equal((await post({expectedUserId:alice,items:[item()]})).status,200);assert.equal(calls,2);assert.equal(api.exports.DELETE,undefined);
});
