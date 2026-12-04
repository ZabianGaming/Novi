import assert from 'node:assert/strict';import {test} from 'node:test';import {readFile} from 'node:fs/promises';import { freshPGlite } from './fixtures/pglite.mjs';
import {TABLES,digest,exportRecovery,verifyRecovery,verifyPersonalRecovery} from '../scripts/retention-recovery.mjs';
test('R22 recovery export pages safely and restores full payloads, cascaded rows and identities only in isolation',async()=>{
 const db=freshPGlite();let tables;
 try{
  await db.exec("set time zone 'UTC';create role anon;create role authenticated;create role service_role bypassrls;");
  for(const file of ['202610170004_job_queues.sql','202610170009_event_outbox.sql','202610170010_activity_diagnostics.sql'])await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await db.exec(`insert into novi_task_definitions(server_id,task_key,name,description,default_trigger_json,max_runtime_seconds,max_attempts,concurrency_group) values('test-server','task','Task','Description','{}',60,1,'task');
   insert into novi_job_runs(server_id,id,task_key,idempotency_key,concurrency_group,max_attempts,state,completed_at) values('test-server','job','task','test','task',1,'completed','2026-10-17T12:00:00.123456Z');
   insert into novi_task_history(server_id,job_run_id,task_key,attempt,status,trigger,ended_at,duration_ms) values('test-server','job','task',1,'completed','manual','2026-10-17T12:00:00.123456Z',10);
   insert into novi_activity_records(server_id,id,severity,category,event_type,message,created_at) values('test-server','activity','info','system','done','Synthetic diagnostic','2026-10-17T12:00:00.123456Z');
   insert into novi_event_outbox(server_id,id,event,audience,created_at) values('test-server','event','{"id":"event","type":"synthetic"}','system','2026-10-17T12:00:00.123456Z');
   insert into novi_event_consumers(server_id,event_id,consumer) values('test-server','event','consumer');`);
  tables={};for(const table of TABLES)tables[table]=(await db.query(`select jsonb_agg(to_jsonb(r)) rows from ${table} r`)).rows[0].rows;
 }finally{await db.close();}
 const source=tables.novi_job_runs[0];tables.novi_job_runs=Array.from({length:1005},(_,i)=>({...source,id:i===0?'job':`job${String(i).padStart(5,'0')}`,idempotency_key:`key-${i}`}));
 let pageReads=0;
 const client={from(table){let head=false,offset=0,end=0;const query={select(_columns,options){head=!!options?.head;return query;},eq(column,value){assert.equal(column,'server_id');assert.equal(value,'test-server');return query;},order(){return query;},range(start,last){offset=start;end=last;return query;},async abortSignal(){if(head)return {count:tables[table].length,error:null};pageReads++;return {data:tables[table].slice(offset,end+1),error:null};}};return query;}};
 const snapshot=await exportRecovery(client,'test-server');assert.equal(snapshot.tables.novi_job_runs.length,1005);assert.ok(pageReads>TABLES.length);assert.equal(snapshot.consistency,'paged_not_transaction_snapshot');
 const proof=await verifyRecovery(snapshot);assert.equal(proof.restored.novi_job_runs,1005);assert.equal(proof.restored.novi_task_history,1);assert.equal(proof.restored.novi_event_consumers,1);assert.equal(proof.fullPayloadChecksumsMatch,true);assert.equal(proof.target,'isolated_in_memory_postgresql_only');
 const corrupted=structuredClone(snapshot);corrupted.tables.novi_activity_records[0].message='Changed';await assert.rejects(()=>verifyRecovery(corrupted),/checksum/);
 const wrongScope=structuredClone(snapshot);wrongScope.tables.novi_job_runs[0].server_id='other-server';wrongScope.hashes.novi_job_runs=digest(wrongScope.tables.novi_job_runs);await assert.rejects(()=>verifyRecovery(wrongScope),/scope/);
 const unsafe=structuredClone(snapshot);unsafe.tables.novi_job_runs[0].result_json={unrepresentable:9007199254740992};unsafe.hashes.novi_job_runs=digest(unsafe.tables.novi_job_runs);await assert.rejects(()=>verifyRecovery(unsafe),/checksum/);
 await assert.rejects(()=>verifyPersonalRecovery({...snapshot,scope:'personal_resume_recovery_only',owners:[]}),/Invalid personal/);
});
test('R22 personal recovery preserves nonzero epochs, offsets, history and measured intervals with owner FKs',async()=>{
 const db=freshPGlite(),owner='11111111-1111-4111-8111-111111111111';let snapshot;
 try{
  await db.exec("set time zone 'UTC';create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;");
  for(const file of ['202610130001_personal_data.sql','202610130002_audiobook_personal_data.sql','202610180022_viewing_history.sql','202610180023_viewing_history_recording.sql','202610180024_watch_time.sql','202610180025_resume_expiry.sql'])await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await db.query('insert into auth.users values($1)',[owner]);await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  await db.query("insert into novi_resume_epochs values($1,'movie:123',2,now()),($1,'book:OL123W',1,now())",[owner]);await db.exec("select novi_save_resume_preferences('days',42)");
  const viewing={viewingId:crypto.randomUUID(),mediaKey:'movie:123',mediaType:'movie',mediaId:'123',metadata:{name:'Synthetic'},origin:'playback',firstObservedAt:'2026-10-17T12:00:00Z',lastObservedAt:'2026-10-17T12:00:10Z',completed:false};
  await db.query('select novi_record_watch_time($1)',[JSON.stringify([{viewing,streamId:crypto.randomUUID(),sequence:1,startedAt:viewing.firstObservedAt,endedAt:viewing.lastObservedAt}])]);
  await db.query("select novi_save_progress($1,'{}')",[JSON.stringify([{resumeGeneration:2,key:'movie:123',tvdbId:123,mediaType:'movie',name:'Synthetic',year:null,positionSeconds:75,durationSeconds:300,completed:false,watchedAt:viewing.lastObservedAt}])]);
  await db.query('select novi_save_listening_progress($1)',[JSON.stringify({resumeGeneration:1,bookId:'OL123W',title:'Book',author:'Author',coverUrl:null,chapterIndex:2,positionSeconds:10,totalPositionSeconds:50,durationSeconds:300,playbackRate:1,completed:false,updatedAt:viewing.lastObservedAt})]);
  snapshot=(await db.query(await readFile(new URL('../docs/archive/retention/resume-recovery-export.sql',import.meta.url),'utf8'))).rows[0].recovery;
 }finally{await db.close();}
 const proof=await verifyPersonalRecovery(snapshot);assert.deepEqual(proof.restored,{novi_viewing_preferences:1,novi_resume_epochs:2,novi_viewing_history:1,novi_watch_coverage:1,novi_playback_progress:1,novi_audiobook_progress:1});assert.equal(proof.fullPayloadChecksumsMatch,true);
 const bad=structuredClone(snapshot);bad.owners=[];await assert.rejects(()=>verifyPersonalRecovery(bad),/scope/);
});
