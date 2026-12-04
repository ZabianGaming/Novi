import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import { freshPGlite } from './fixtures/pglite.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runRetentionMaintenance} from '../modules/retention/maintenance.ts';
import {createDefaultTaskExecutors} from '../modules/tasks/default-executors.ts';
import {enqueueDueTasks} from '../modules/tasks/scheduler.ts';
import {TaskWorker} from '../modules/tasks/worker.ts';
import {createLocalD1} from '../services/local-d1.mjs';

test('R23 uses one bounded call per enabled scope, without draining or retrying',async()=>{
 const keys=['NOVI_RETENTION_EXECUTION_ENABLED','NOVI_RESUME_EXPIRY_ENABLED','NOVI_JOB_STORE','NOVI_ACTIVITY_STORE','NOVI_EVENT_STORE','NOVI_SOURCE_STORE','NOVI_PLAYBACK_STORE','NOVI_CATALOG_STORE','SUPABASE_URL','SUPABASE_SECRET_KEY','NOVI_SERVER_ID'];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const oldFetch=globalThis.fetch;
 const calls=[];let fail=false;let busy=false;let full=false;
 try{
  for(const k of keys)delete process.env[k];
  globalThis.fetch=async()=>{throw Error('Unexpected request')};
  assert.equal(await runRetentionMaintenance(),null);
  Object.assign(process.env,{SUPABASE_URL:'https://maintenance.test',SUPABASE_SECRET_KEY:'test-secret',NOVI_SERVER_ID:'home'});
  for(const k of keys.filter(k=>k.endsWith('_STORE')))process.env[k]='supabase';
  globalThis.fetch=async(input,init)=>{
   const r=new Request(input,init);const args=await r.json();calls.push({path:new URL(r.url).pathname,args});
   if(fail)return Response.json({message:'private error'},{status:500});
   if(r.url.endsWith('/novi_retention_execute'))return Response.json({status:busy?'busy':'completed',totalDeleted:full?100:0,deleted:{jobs:0,job_history:0,activity:full?100:0,events:0,event_receipts:0}});
   assert.ok(r.url.endsWith('/novi_expire_resume_positions'));
   return Response.json({state:busy?'busy':'complete',expired:full?100:0});
  };
  process.env.NOVI_RETENTION_EXECUTION_ENABLED='true';
  assert.equal((await runRetentionMaintenance()).resume,null);assert.equal(calls.length,1);
  assert.deepEqual(calls[0].args,{p_server_id:'home',p_categories:['jobs','activity','events'],p_limit:100});
  process.env.NOVI_RETENTION_EXECUTION_ENABLED='false';process.env.NOVI_RESUME_EXPIRY_ENABLED='true';
  assert.equal((await runRetentionMaintenance()).operational,null);assert.equal(calls.length,2);assert.deepEqual(calls[1].args,{p_limit:100});
  process.env.NOVI_RETENTION_EXECUTION_ENABLED='true';
  full=true;const executor=createDefaultTaskExecutors({}).get('activity.prune');
  const result=await executor({}, {heartbeat:async()=>{},throwIfCancelled:async()=>{},signal:new AbortController().signal});
  assert.equal(result.operational.totalDeleted,100);assert.equal(result.resume.expired,100);assert.equal(calls.length,4,'A full batch must not trigger a drain loop');
  full=false;busy=true;await runRetentionMaintenance();assert.equal(calls.length,6,'Busy scopes stop after one call');
  fail=true;await assert.rejects(runRetentionMaintenance);assert.equal(calls.length,7,'An operational error stops the task without retrying or starting resume expiry');
 }finally{globalThis.fetch=oldFetch;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});

test('R23 reuses durable twice-daily buckets and terminally fails an ambiguous pass',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'novi-retention-schedule-'));const db=createLocalD1(join(dir,'test.sqlite'));
 const flag=process.env.NOVI_RETENTION_EXECUTION_ENABLED;const mode=process.env.NOVI_JOB_STORE;
 try{
  delete process.env.NOVI_JOB_STORE;process.env.NOVI_RETENTION_EXECUTION_ENABLED='true';
  const now=new Date();const bucket=Math.floor(now.getTime()/43200000);
  assert.equal(await enqueueDueTasks(db,now,['activity.prune']),1);
  assert.equal(await enqueueDueTasks(db,new Date(now.getTime()+1),['activity.prune']),0);
  const definition=await db.prepare("select max_attempts as attempts from task_definitions where task_key='activity.prune'").first();assert.equal(definition.attempts,1);
  const worker=new TaskWorker(db,createDefaultTaskExecutors(db),'test-worker');
  assert.equal((await worker.runOnce())[0].state,'failed');
  assert.equal((await worker.runOnce()).length,0,'No retry after uncertain cleanup failure');
  assert.equal(await enqueueDueTasks(db,new Date((bucket+1)*43200000),['activity.prune']),1);
  assert.equal((await db.prepare("select count(*) n from job_runs where task_key='activity.prune'").first()).n,2);
 }finally{if(flag===undefined)delete process.env.NOVI_RETENTION_EXECUTION_ENABLED;else process.env.NOVI_RETENTION_EXECUTION_ENABLED=flag;if(mode===undefined)delete process.env.NOVI_JOB_STORE;else process.env.NOVI_JOB_STORE=mode;db.close();await rm(dir,{recursive:true,force:true});}
});

test('R23 owner release refuses changed candidates/preferences and enables only reviewed controls',async()=>{
 const db=freshPGlite();try{
  await db.exec(`create table novi_retention_controls(server_id text primary key,enabled_categories text[]);
   create table novi_resume_expiry_control(singleton boolean,enabled boolean);insert into novi_resume_expiry_control values(true,false);
   create table novi_viewing_preferences(resume_mode text);
   create table preview_fixture(data jsonb);insert into preview_fixture values('{"categories":[{"category":"jobs","eligible_count":1}]}');
   create function novi_retention_preview(text) returns jsonb language sql as $$select data from preview_fixture$$;`);
  const sql=(await readFile(new URL('../docs/archive/retention/retention-r23-enable.sql',import.meta.url),'utf8')).replaceAll('__SERVER_ID__','home');
  await assert.rejects(db.exec(sql),/preview changed/);await db.exec('rollback');
  assert.equal((await db.query('select count(*) n from novi_retention_controls')).rows[0].n,0);
  await db.exec(`update preview_fixture set data='{"categories":[{"category":"jobs","eligible_count":0}]}';insert into novi_viewing_preferences values('days')`);
  await assert.rejects(db.exec(sql),/resume preview changed/);await db.exec('rollback');
  assert.equal((await db.query('select enabled from novi_resume_expiry_control')).rows[0].enabled,false);
  await db.exec('delete from novi_viewing_preferences');await db.exec(sql);
  assert.deepEqual((await db.query('select * from novi_retention_controls')).rows,[{server_id:'home',enabled_categories:['jobs','activity','events']}]);
  assert.equal((await db.query('select enabled from novi_resume_expiry_control')).rows[0].enabled,true);
 }finally{await db.close();}
});
