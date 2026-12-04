import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
const alice="11111111-1111-4111-8111-111111111111", bob="22222222-2222-4222-8222-222222222222";
const contribution=(start,end,extra={})=>({streamId:crypto.randomUUID(),sequence:1,startedAt:start,endedAt:end,viewing:{viewingId:crypto.randomUUID(),mediaKey:"movie:123",mediaType:"movie",mediaId:"123",metadata:{name:"Example"},origin:"playback",firstObservedAt:start,lastObservedAt:end,completed:false},...extra});
test("R14-R17 authoritative coverage, union totals, dated metrics and account permissions",async t=>{
 const db=freshPGlite();
 const user=async id=>{await db.exec("reset role");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||""]);await db.exec(`set role ${id?"authenticated":"anon"}`)};
 const save=items=>db.query("select novi_record_watch_time($1::jsonb)",[JSON.stringify(items)]);
 const totals=async(from="2026-10-17",to=from,key=null,view=null)=>(await db.query("select novi_watch_time_totals($1,$2,$3,$4) as result",[from,to,key,view])).rows[0].result;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
   create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;`);
  await db.query("insert into auth.users values($1),($2)",[alice,bob]);
  for(const file of ["202610130001_personal_data.sql","202610180022_viewing_history.sql","202610180023_viewing_history_recording.sql","202610180024_watch_time.sql","202610180024_watch_time.sql"]) await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),"utf8"));
  await user(alice);
  const first=contribution("2026-10-17T12:00:00Z","2026-10-17T12:00:10Z");
  await t.test("duplicate, growing and out-of-order sequence reports union without double counting",async()=>{
   await save([first,first]);assert.equal((await totals()).accountSeconds,10);
   const next={...first,sequence:3,startedAt:"2026-10-17T12:00:20Z",endedAt:"2026-10-17T12:00:30Z",viewing:{...first.viewing,lastObservedAt:"2026-10-17T12:00:30Z"}};
   await save([next]);await save([{...first,sequence:2,startedAt:"2026-10-17T12:00:10Z",endedAt:"2026-10-17T12:00:20Z",viewing:next.viewing}]);await save([first]);
   assert.equal((await totals()).accountSeconds,30);
   const rows=(await db.query("select max_sequence,covered::text as covered from novi_watch_coverage")).rows;assert.equal(rows.length,1);assert.equal(Number(rows[0].max_sequence),3);assert.equal(rows[0].covered.split("[").length,2);
  });
  await t.test("cross-device and different-title overlaps count once for account, preserve title/viewing attribution",async()=>{
   const overlap=contribution("2026-10-17T12:00:05Z","2026-10-17T12:00:15Z");await save([overlap]);
   const other=contribution("2026-10-17T12:00:25Z","2026-10-17T12:00:35Z");other.viewing.mediaKey="movie:456";other.viewing.mediaId="456";await save([other]);
   assert.equal((await totals()).accountSeconds,35);assert.equal((await totals(undefined,undefined,"movie:123")).selectedSeconds,30);
   assert.equal((await totals(undefined,undefined,"movie:456")).selectedSeconds,10);assert.equal((await totals(undefined,undefined,null,overlap.viewing.viewingId)).selectedSeconds,10);
  });
  await t.test("invalid/mixed batches roll back history and time; no manual, giant gap, future or stream reassignment",async()=>{
   const before=await totals();
   for(const bad of [{...first,sequence:0},{...first,sequence:1.5},{...first,endedAt:first.startedAt},{...first,endedAt:"2026-10-17T12:00:16Z"},
    {...first,viewing:{...first.viewing,origin:"manual",completed:true,firstObservedAt:first.endedAt}}, {...first,user_id:bob},
    contribution("2999-01-01T00:00:00Z","2999-01-01T00:00:10Z"), {...first,viewing:{...first.viewing,viewingId:crypto.randomUUID()}}]) await assert.rejects(()=>save([bad]));
   const fresh=contribution("2026-10-16T12:00:00Z","2026-10-16T12:00:10Z");await assert.rejects(()=>save([fresh,{...first,sequence:0}]));
   assert.equal((await db.query("select count(*)::int n from novi_viewing_history where viewing_id=$1",[fresh.viewing.viewingId])).rows[0].n,0);assert.deepEqual(await totals(),before);
   await assert.rejects(()=>save(Array.from({length:101},()=>first)));
  });
  await t.test("offline original dates, UTC midnight splitting and DST date boundaries use saved IANA zone",async()=>{
   await db.query("select novi_save_viewing_time_zone('UTC')");
   await save([contribution("2026-10-15T23:59:55Z","2026-10-16T00:00:05Z")]);
   let rows=(await totals("2026-10-15","2026-10-16")).days;assert.deepEqual(rows.map(row=>row.seconds),[5,5]);
   await db.query("select novi_save_viewing_time_zone('America/New_York')");
   await save([contribution("2026-03-08T04:59:55Z","2026-03-08T05:00:05Z"),contribution("2026-03-08T06:59:55Z","2026-03-08T07:00:05Z")]);
   rows=(await totals("2026-03-07","2026-03-08")).days;assert.deepEqual(rows.map(row=>row.seconds),[5,15]);
   await save([contribution("2025-11-02T05:59:55Z","2025-11-02T06:00:05Z")]);assert.equal((await totals("2025-11-02")).days[0].seconds,10);
   const before=(await totals()).accountSeconds;await db.query("select novi_save_viewing_time_zone('Asia/Tokyo')");assert.equal((await totals()).accountSeconds,before);
   const all=await totals("2025-11-01","2026-10-18");assert.equal(all.days.reduce((sum,row)=>sum+row.seconds,0),all.selectedSeconds);
   for(const zone of ["bad","EST","+05:00","posix/UTC"])await assert.rejects(()=>db.query("select novi_save_viewing_time_zone($1)",[zone]));
   await assert.rejects(()=>totals("2025-01-01","2026-10-17"));
  });
  await t.test("unknown history is explicit and progress/session removal cannot remove totals",async()=>{
   const manual={...first.viewing,viewingId:crypto.randomUUID(),origin:"manual",completed:true,firstObservedAt:first.endedAt};
   const old={...first.viewing,viewingId:crypto.randomUUID()};await db.query("select novi_record_viewings($1::jsonb)",[JSON.stringify([manual,old])]);
   assert.equal((await totals()).unmeasuredPlaybackViewings,1);assert.equal((await totals()).measurementStatus,"observed_only");
   const before=(await totals()).accountSeconds;await db.query("select novi_save_progress('[]',array['movie:123'])");assert.equal((await totals()).accountSeconds,before);
   await db.exec("reset role");const parents=(await db.query("select confrelid::regclass::text parent from pg_constraint where conrelid='novi_watch_coverage'::regclass and contype='f'")).rows;assert.deepEqual(parents.map(row=>row.parent),["novi_viewing_history"]);await user(alice);
  });
  await t.test("account-scoped reads/writes, direct mutation denial and account deletion cascade",async()=>{
   await user(bob);assert.equal((await totals()).accountSeconds,0);assert.equal((await totals()).timeZone,"America/New_York");await save([first]);assert.equal((await totals()).accountSeconds,10);
   for(const table of ["novi_watch_coverage","novi_viewing_preferences"])await assert.rejects(()=>db.exec(`delete from ${table}`),e=>e.code==="42501");
   await user(null);for(const action of [()=>save([first]),()=>totals(),()=>db.exec("select * from novi_watch_coverage"),()=>db.exec("select novi_save_viewing_time_zone('UTC')")])await assert.rejects(action,e=>e.code==="42501");
   await db.exec("reset role;set role service_role");await assert.rejects(()=>totals(),e=>e.code==="42501");
   await db.exec("reset role");await db.query("delete from auth.users where id=$1",[bob]);assert.equal((await db.query("select count(*)::int n from novi_watch_coverage where user_id=$1",[bob])).rows[0].n,0);await user(alice);assert.ok((await totals()).accountSeconds>10);
  });
 }finally{await db.close()}
});
