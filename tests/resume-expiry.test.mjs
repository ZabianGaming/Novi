import assert from 'node:assert/strict';import {test} from 'node:test';import {readFile} from 'node:fs/promises';import { freshPGlite } from './fixtures/pglite.mjs';
const alice='11111111-1111-4111-8111-111111111111',bob='22222222-2222-4222-8222-222222222222';
test('R18-R21 preference, disabled expiry and durable generation fencing',async t=>{
 const db=freshPGlite({postgresqlconf:'max_prepared_transactions=5'});const user=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec(`set role ${id?'authenticated':'anon'}`)};
 const prefs=async(mode,days=null)=>(await db.query('select novi_save_resume_preferences($1,$2) p',[mode,days])).rows[0].p;
 const save=record=>db.query("select novi_save_progress($1,'{}')",[JSON.stringify([record])]);
 const progress=(id=123,extra={})=>({key:`movie:${id}`,tvdbId:id,mediaType:'movie',name:'Movie',year:null,positionSeconds:75,durationSeconds:300,completed:false,watchedAt:'2026-10-18T12:00:00Z',...extra});
 const viewing=(id=123,at='2020-01-01T12:00:00Z',extra={})=>({viewingId:crypto.randomUUID(),mediaKey:`movie:${id}`,mediaType:'movie',mediaId:String(id),metadata:{name:'Movie'},origin:'playback',firstObservedAt:at,lastObservedAt:at,completed:false,...extra});
 const history=rows=>db.query('select novi_record_viewings($1)',[JSON.stringify(rows)]);
 const run=async(limit=100)=>{await db.exec('reset role;set role service_role');const result=(await db.query('select novi_expire_resume_positions($1) r',[limit])).rows[0].r;await user(alice);return result};
 const count=async(table)=>(await db.query(`select count(*)::int n from ${table}`)).rows[0].n;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;create table novi_playback_sessions(user_id text,state text,last_heartbeat_at timestamptz);`);
  await db.query('insert into auth.users values($1),($2)',[alice,bob]);
  for(const file of ['202610130001_personal_data.sql','202610130002_audiobook_personal_data.sql','202610180022_viewing_history.sql','202610180023_viewing_history_recording.sql','202610180024_watch_time.sql','202610180025_resume_expiry.sql','202610180025_resume_expiry.sql'])await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await user(alice);
  await t.test('Never is explicit by default; custom bounds and account isolation',async()=>{
   assert.deepEqual((await db.query('select novi_resume_preferences() p')).rows[0].p,{mode:'never',days:null,expiryEnabled:false});
   for(const [mode,days] of [['days',null],['days',0],['days',3651],['never',14],['bad',null],[null,null]])await assert.rejects(()=>prefs(mode,days));
   assert.equal((await prefs('days',42)).days,42);
   await db.query("select novi_save_viewing_time_zone('UTC')");
   assert.equal((await db.query('select novi_resume_preferences() p')).rows[0].p.days,42,'R25 time-zone saves preserve the finite resume policy');
   await prefs('never');assert.equal((await db.query('select time_zone from novi_viewing_preferences where user_id=auth.uid()')).rows[0].time_zone,'UTC','Resume changes preserve the saved statistics time zone');
   await prefs('days',42);await user(bob);assert.equal((await db.query('select novi_resume_preferences() p')).rows[0].p.mode,'never');await user(alice);
   assert.equal((await run()).state,'disabled');await assert.rejects(()=>db.exec('select novi_expire_resume_positions(100)'),e=>e.code==='42501');
  });
  const old=viewing();await history([old]);await save(progress());
  await t.test('expiry control is off, then finite policy deletes position but preserves history/time',async()=>{
   const measured={viewing:{...old,lastObservedAt:'2020-01-01T12:00:10Z'},streamId:crypto.randomUUID(),sequence:1,startedAt:old.firstObservedAt,endedAt:'2020-01-01T12:00:10Z'};await db.query('select novi_record_watch_time($1)',[JSON.stringify([measured])]);
   await run();assert.equal(await count('novi_playback_progress'),1);
   await db.exec('reset role;update novi_resume_expiry_control set enabled=true');await user(alice);
   await db.exec("reset role;begin;lock table novi_playback_progress in row exclusive mode;prepare transaction 'resume-writer'");
   assert.deepEqual(await run(),{state:'busy',expired:0});await db.exec('reset role');await db.exec("rollback prepared 'resume-writer'");await user(alice);
   assert.deepEqual(await run(),{state:'complete',expired:1});assert.equal(await count('novi_playback_progress'),0);assert.equal(await count('novi_viewing_history'),1);assert.equal(await count('novi_watch_coverage'),1);
   const fence=(await db.query('select novi_resume_fences() f')).rows[0].f[0];assert.equal(fence.generation,1);assert.equal('positionSeconds' in fence,false);
   await save(progress(123,{watchedAt:'2099-01-01T00:00:00Z'}));assert.equal(await count('novi_playback_progress'),0);await save(progress(123,{resumeGeneration:1}));assert.equal(await count('novi_playback_progress'),1);
  });
  await t.test('repeated expiry increments fence, fresh viewing prevents expiry; metadata and manual marks do not renew inactivity',async()=>{
   assert.equal((await run()).expired,1);assert.equal((await run()).expired,0);
   await save(progress(123,{resumeGeneration:1}));assert.equal(await count('novi_playback_progress'),0);
   const now=new Date().toISOString();await history([viewing(123,now)]);await save(progress(123,{resumeGeneration:2}));assert.equal((await run()).expired,0);
   await history([viewing(456),viewing(456,now,{origin:'manual',completed:true})]);await save(progress(456));assert.equal((await run()).expired,1);
  });
  await t.test('Never, unknown activity and recent active account sessions protect resume',async()=>{
   await history([viewing(456)]);await save(progress(456,{resumeGeneration:1}));await prefs('never');assert.equal((await run()).expired,0);
   await prefs('days',14);await save(progress(999)); // no reliable actual-viewing evidence
   await db.exec('reset role');await db.query("insert into novi_playback_sessions values($1,'paused',now())",[alice]);await user(alice);assert.equal((await run()).expired,0);
   await db.exec('reset role;delete from novi_playback_sessions');await user(alice);assert.equal((await run()).expired,1);assert.ok((await db.query("select 1 from novi_playback_progress where progress_key='movie:999'")).rows.length);
  });
  await t.test('audiobook positions expire; completion persists without offsets; direct stale REST writes are fenced',async()=>{
   const book={bookId:'OL123W',title:'Book',author:'Author',coverUrl:null,chapterIndex:2,positionSeconds:50,totalPositionSeconds:250,durationSeconds:900,playbackRate:1,completed:false,updatedAt:'2026-10-18T12:00:00Z'};
   await history([viewing(123,'2020-01-01T12:00:00Z',{mediaKey:'book:OL123W',mediaType:'book',mediaId:'OL123W'})]);await db.query('select novi_save_listening_progress($1)',[JSON.stringify(book)]);assert.equal((await run()).expired,1);assert.equal(await count('novi_audiobook_progress'),0);
   await db.query('select novi_save_listening_progress($1)',[JSON.stringify({...book,updatedAt:'2099-01-01'})]);assert.equal(await count('novi_audiobook_progress'),0);
   await db.query('select novi_save_listening_progress($1)',[JSON.stringify({...book,resumeGeneration:1,completed:true})]);assert.equal((await run()).expired,1);
   const row=(await db.query('select record from novi_audiobook_progress')).rows[0].record;assert.equal(row.completed,true);for(const key of ['positionSeconds','totalPositionSeconds','chapterIndex'])assert.equal(row[key],0);
   await history([viewing(456)]);await save(progress(456,{resumeGeneration:2,completed:true}));await run();const video=(await db.query("select record from novi_playback_progress where progress_key='movie:456'")).rows[0].record;assert.equal(video.completed,true);assert.equal(video.positionSeconds,0);assert.equal(video.playbackHref,null);
   await db.query("insert into novi_playback_progress(user_id,progress_key,record,watched_at) values($1,'movie:456',$2,'2099-01-01') on conflict(user_id,progress_key) do update set record=excluded.record",[alice,JSON.stringify(progress(456))]);assert.equal((await db.query("select record->>'positionSeconds' p from novi_playback_progress where progress_key='movie:456'")).rows[0].p,'0');
  });
  await t.test('generation tables are immutable to browsers and account deletion removes fences',async()=>{
   await assert.rejects(()=>db.exec('delete from novi_resume_epochs'),e=>e.code==='42501');await assert.rejects(()=>db.exec('update novi_resume_expiry_control set enabled=true'),e=>e.code==='42501');
   await user(bob);assert.equal((await db.query('select novi_resume_fences() f')).rows[0].f.length,0);await user(null);await assert.rejects(()=>db.exec('select novi_resume_preferences()'),e=>e.code==='42501');
   await db.exec('reset role');await db.query('delete from auth.users where id=$1',[alice]);assert.equal(await count('novi_resume_epochs'),0);
  });
  await t.test('issue #42: positions expire only after the account itself chooses a finite period',async()=>{
   const positions=async()=>{await db.exec('reset role');const n=(await db.query('select count(*)::int n from novi_playback_progress where user_id=$1',[bob])).rows[0].n;await user(bob);return n};
   await db.exec('reset role');
   assert.equal((await db.query('select enabled from novi_resume_expiry_control')).rows[0].enabled,true,'the owner control is on for this check');
   assert.equal((await db.query('select count(*)::int n from novi_viewing_preferences where user_id=$1',[bob])).rows[0].n,0,'Bob never saved a resume choice');
   await user(bob);assert.equal((await db.query('select novi_resume_preferences() p')).rows[0].p.mode,'never','Never is the default');
   await history([viewing(777)]);await save(progress(777));assert.equal(await positions(),1);
   assert.deepEqual(await run(),{state:'complete',expired:0},'no saved preference: nothing expires');await user(bob);assert.equal(await positions(),1);
   await prefs('never');assert.equal((await run()).expired,0,'explicit Never: nothing expires');await user(bob);assert.equal(await positions(),1);
   await prefs('days',14);assert.equal((await run()).expired,1,'a finite period the account chose applies');await user(bob);assert.equal(await positions(),0);
  });
 }finally{await db.close()}
});
