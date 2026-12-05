import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import { freshPGlite } from './fixtures/pglite.mjs';
import {runRetentionMaintenance} from '../modules/retention/maintenance.ts';

test('R23 uses one bounded call per enabled scope, without draining or retrying',async()=>{
 const keys=['NOVI_RETENTION_EXECUTION_ENABLED','NOVI_RESUME_EXPIRY_ENABLED','SUPABASE_URL','SUPABASE_SECRET_KEY','NOVI_SERVER_ID'];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const oldFetch=globalThis.fetch;
 const calls=[];let fail=false;let busy=false;let full=false;
 try{
  for(const k of keys)delete process.env[k];
  globalThis.fetch=async()=>{throw Error('Unexpected request')};
  assert.equal(await runRetentionMaintenance(),null);
  Object.assign(process.env,{SUPABASE_URL:'https://maintenance.test',SUPABASE_SECRET_KEY:'test-secret',NOVI_SERVER_ID:'home'});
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
  full=true;const result=await runRetentionMaintenance();
  assert.equal(result.operational.totalDeleted,100);assert.equal(result.resume.expired,100);assert.equal(calls.length,4,'A full batch must not trigger a drain loop');
  full=false;busy=true;await runRetentionMaintenance();assert.equal(calls.length,6,'Busy scopes stop after one call');
  fail=true;await assert.rejects(runRetentionMaintenance);assert.equal(calls.length,7,'An operational error stops the task without retrying or starting resume expiry');
 }finally{globalThis.fetch=oldFetch;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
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
