import assert from 'node:assert/strict';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { freshPGlite } from './fixtures/pglite.mjs';
import { D1ActivityRepository } from '../modules/observability/activity-repository.ts';
import { ActivityStorageError,cloudActivityEnabled } from '../modules/observability/cloud-store.ts';
import { sanitizeActivityDetail } from '../modules/observability/types.ts';
import { recordArtifactDiagnostic } from '../modules/playback/artifact-diagnostics.ts';
import { createDefaultEventRegistry } from '../modules/events/default-registry.ts';
import { createLocalD1 } from '../services/local-d1.mjs';
import { createWatchTrace } from '../modules/acquisition/watch-trace.ts';

const record = (id, extra={}) => ({id,severity:'info',category:'test',eventType:'test.event',userId:null,deviceId:null,itemId:null,sessionId:null,taskRunId:null,message:'Activity',detail:null,createdAt:new Date().toISOString(),...extra});
const diagnostic = (id,extra={}) => record(id,{category:'playback-client',eventType:'playback.client.waiting',userId:'alice',deviceId:'device',itemId:'item',sessionId:'session-alice',detail:{elapsedMs:100,buffered:[[0,6]]},...extra});
const holdCases = [
 ['category-client',{category:'playback-client'}],['category-selection',{category:'playback-selection'}],
 ['category-server',{category:'playback-server'}],['category-delivery',{category:'playback-delivery'}],
 ['category-transcode',{category:'transcode'}],['category-case',{category:' PLAYBACK-Custom '}],
 ['event-dash',{eventType:'playback-started.v1'}],['event-dot',{eventType:'playback.client.playing'}],
 ['event-transcode',{eventType:'transcode-failed.v1'}],['event-case',{eventType:' TRANSCODE.custom '}],
 ['session',{sessionId:'missing-session'}],['task-playback',{taskRunId:'hold-playback-task'}],
 ['task-transcode',{taskRunId:'hold-transcode-task'}],['task-unknown',{taskRunId:'hold-missing-task'}],
 ['task-other-server',{taskRunId:'hold-remote-task'}],
];

test('cloud activity and diagnostic authority is scoped, bounded, redacted and independent of SQLite',async t=>{
 const keys=['NOVI_ACTIVITY_STORE','NOVI_PLAYBACK_STORE','NOVI_SOURCE_STORE','NOVI_CATALOG_STORE','SUPABASE_URL','SUPABASE_SECRET_KEY','NOVI_SERVER_ID'];
 const original=Object.fromEntries(keys.map(k=>[k,process.env[k]])); const originalFetch=globalThis.fetch;
 Object.assign(process.env,{NOVI_ACTIVITY_STORE:'supabase',NOVI_PLAYBACK_STORE:'supabase',NOVI_SOURCE_STORE:'supabase',NOVI_CATALOG_STORE:'supabase',SUPABASE_URL:'https://activity.example.test',SUPABASE_SECRET_KEY:'service-test',NOVI_SERVER_ID:'home'});
 const pg=freshPGlite(); let unavailable=false;
 const local={prepare(){throw Error('Unexpected SQLite activity access');},batch(){throw Error('Unexpected SQLite activity write');}};
 const repo=new D1ActivityRepository(local);
 const scalar=async(sql,args=[]) => (await pg.query(sql,args)).rows[0]?.value;
 try{
  await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  for(const name of ['202610170002_catalog.sql','202610170003_sources.sql','202610170004_job_queues.sql','202610170006_playback_sessions.sql','202610170010_activity_diagnostics.sql','202610170010_activity_diagnostics.sql','202610180016_activity_playback_hold.sql','202610180016_activity_playback_hold.sql'])await pg.exec(await readFile(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'));
  await pg.exec('set role service_role');
  await pg.query("select novi_upsert_catalog('home',$1::jsonb,'[]'::jsonb)",[JSON.stringify([{id:'item',kind:'movie',preferred_title:'Item',sort_title:'item',state:'active'}])]);
  await pg.query("select novi_upsert_sources('home',$1::jsonb,null)",[JSON.stringify([{id:'source',item_id:'item',provider:'torbox',provider_key:'1:2',protocol:'https',display_name:'Item',fingerprint:'f'}])]);
  for(const user of ['alice','bob']){
   await pg.query("select novi_register_device('home',$1,$2::jsonb)",[user,JSON.stringify({id:'device',name:'Device',client:'Browser',client_version:'1',profile_json:{},profile_version:1,capability_hash:'hash'})]);
   await pg.query("select novi_create_playback_session('home',$1::jsonb)",[JSON.stringify({id:`session-${user}`,user_id:user,device_id:'device',item_id:'item',source_id:'source',plan_signature:'signature',plan_json:{sourceId:'source',deviceProfileId:'device',method:'direct-play',signature:'signature'},position_seconds:0})]);
  }
  globalThis.fetch=async(input,init)=>{
   const request=new Request(input,init);const url=new URL(request.url);
   assert.equal(url.origin,'https://activity.example.test');assert.equal(request.headers.get('apikey'),'service-test');
   if(unavailable)return Response.json({message:'token=private-provider-error'},{status:503});
   const name=url.pathname.split('/').at(-1);assert.ok(['novi_append_activity','novi_append_diagnostics','novi_list_activity','novi_prune_activity'].includes(name));
   const entries=Object.entries(await request.json());assert.equal(entries.find(([k])=>k==='p_server_id')[1],process.env.NOVI_SERVER_ID);
   const args=entries.map(([,v])=>v!==null&&typeof v==='object'?JSON.stringify(v):v);
   const params=entries.map(([k],i)=>{assert.match(k,/^p_[a-z_]+$/);return `${k}=>$${i+1}`;});
   try{return Response.json(await scalar(`select public.${name}(${params.join(',')}) as value`,args)??null);}catch{return Response.json({message:'private SQL failure'},{status:400});}
  };

  await t.test('acquisition summaries persist through the real cloud RPC without SQLite and remain server scoped',async()=>{
   const trace=createWatchTrace({tvdbId:76703,mediaType:'series',season:5,episode:12,userId:'alice',deviceId:'device'},{database:local});
   try{
    trace.report('account');assert.equal(await trace.finish({state:'ready',streamHref:'/watch/25/2?token=never-retain',detail:'Ready'}),true);
    const rows=await repo.list({category:'playback-acquisition'});assert.equal(rows.length,1);
    assert.equal(rows[0].detail.reusedAccountCopy,true);assert.equal(rows[0].detail.indexersContacted,false);
    assert.doesNotMatch(JSON.stringify(rows),/never-retain/);
    process.env.NOVI_SERVER_ID='away';assert.equal((await repo.list({category:'playback-acquisition'})).length,0);
   }finally{process.env.NOVI_SERVER_ID='home';await pg.query('delete from novi_activity_records where id=$1',[trace.id]);}
  });
  await t.test('activity CRUD retains filters, timestamps and duplicate semantics',async()=>{
   await repo.append(record('one',{severity:'warning',detail:{nested:[{token:'private',path:'private',safe:3}]}}));
   await assert.rejects(repo.append(record('one')),ActivityStorageError);
   await repo.append(record('one'),true);
   const rows=await new D1ActivityRepository().list({severity:'warning',category:'test',limit:1});assert.equal(rows.length,1);assert.equal(rows[0].id,'one');
   assert.deepEqual(rows[0].detail,{nested:[{token:'[redacted]',path:'[redacted]',safe:3}]});
   assert.equal((await repo.list({severity:'error'})).length,0);
   assert.equal((await repo.list({limit:1000})).length,1);
  });
  await t.test('SQL independently redacts nested fields and limits recursive structures',async()=>{
   await pg.query("select novi_append_activity('home',$1::jsonb)",[JSON.stringify(record('direct',{detail:{nested:{authorization:'private',safe:1}}}))]);
   assert.equal(await scalar("select detail->'nested'->>'authorization' as value from novi_activity_records where id='direct'"),'[redacted]');
   const cyclic={};cyclic.nested=cyclic;assert.ok(JSON.stringify(sanitizeActivityDetail(cyclic)).includes('[truncated]'));
   await assert.rejects(repo.append(record('bad',{severity:'invalid'})),ActivityStorageError);
  });
  await t.test('server scopes cannot read or prune each other',async()=>{
   process.env.NOVI_SERVER_ID='away';await repo.append(record('one',{createdAt:'2000-01-01T00:00:00.000Z'}));
   assert.equal((await repo.list()).length,1);process.env.NOVI_SERVER_ID='home';
   assert.equal((await repo.list()).length,2);assert.equal(await repo.prune('2020-01-01T00:00:00.000Z'),0);
   assert.equal(await scalar("select count(*)::integer as value from novi_activity_records where server_id='away'"),1);
  });
  await t.test('diagnostics validate ownership and batch scope before any insertion',async()=>{
   for(const extra of [{userId:'bob'},{deviceId:'foreign'},{itemId:'other'},{sessionId:'missing'}])await assert.rejects(repo.appendDiagnostics([diagnostic('invalid',extra)]),ActivityStorageError);
   await assert.rejects(repo.appendDiagnostics([diagnostic('first'),diagnostic('second',{userId:'bob'})]),ActivityStorageError);
   assert.equal((await repo.list({category:'playback-client'})).length,0);
   process.env.NOVI_SERVER_ID='away';await assert.rejects(repo.appendDiagnostics([diagnostic('foreign-server')]),ActivityStorageError);process.env.NOVI_SERVER_ID='home';
  });
  await t.test('atomic client budgets cap concurrent batches and preserve account associations',async()=>{
   const base=diagnostic('seed');
   await pg.query("insert into novi_activity_records(server_id,id,severity,category,event_type,user_id,device_id,item_id,session_id,message,detail,created_at) select 'home','seed-'||i,'info','playback-client','playback.client.waiting','alice','device','item','session-alice','Diagnostic','{}'::jsonb,now() from generate_series(1,198) i");
   const counts=await Promise.all([repo.appendDiagnostics(Array.from({length:8},(_,i)=>({...base,id:`a-${i}`}))),repo.appendDiagnostics(Array.from({length:8},(_,i)=>({...base,id:`b-${i}`})))]);
   assert.equal(counts.reduce((a,b)=>a+b,0),2);
   assert.equal((await repo.list({sessionId:'session-alice',userId:'alice',limit:200})).length,200);
   assert.equal(await repo.appendDiagnostics([diagnostic('bob-diagnostic',{userId:'bob',sessionId:'session-bob'})]),1);
   assert.equal((await repo.list({sessionId:'session-alice',userId:'bob'})).length,0);
  });
  await t.test('artifact diagnostics suppress repeated initial responses, cap failures and never interrupt delivery',async()=>{
   const session={id:'session-alice',userId:'alice',deviceId:'device',itemId:'item'};
   await recordArtifactDiagnostic(local,session,'index.m3u8',200,5);await recordArtifactDiagnostic(local,session,'index.m3u8',200,5);
   assert.equal((await repo.list({category:'playback-delivery'})).length,1);
   for(let i=0;i<35;i++)await recordArtifactDiagnostic(local,session,'segment-00001.m4s',500,10);
   assert.equal((await repo.list({category:'playback-delivery'})).length,30);
   unavailable=true;await recordArtifactDiagnostic(local,session,'index.m3u8',500,10);unavailable=false;
  });
  await t.test('event activity consumers are idempotent without local storage',async()=>{
   const handler=createDefaultEventRegistry(local).consumers('library-item-updated.v1')[0][1];
   const event={id:'event-one',type:'library-item-updated.v1',occurredAt:new Date().toISOString(),aggregateType:'library-item',aggregateId:'item',actorUserId:null,correlationId:'proof',payload:{}};
   await handler(event);await handler(event);assert.equal((await repo.list({category:'library'})).length,1);
  });
  await t.test('retention removes only this server old records',async()=>{
   await repo.append(record('old',{createdAt:'2000-01-01T00:00:00.000Z'}));assert.equal(await repo.prune('2020-01-01T00:00:00.000Z'),1);
   assert.equal(await scalar("select count(*)::integer as value from novi_activity_records where server_id='away'"),1);
   await assert.rejects(repo.prune('2999-01-01T00:00:00.000Z'),ActivityStorageError);
  });
  await t.test('playback hold preserves old evidence, unknown references and exact-cutoff rows without changing ordinary retention',async()=>{
   for(const [server,id,key] of [['home','hold-playback-task','playback.expire-sessions'],['home','hold-transcode-task','transcode.reconcile'],['home','hold-ordinary-task','metadata.refresh-stale'],['away','hold-remote-task','metadata.refresh-stale']]){
    await pg.query('insert into novi_job_runs(server_id,id,task_key,idempotency_key,concurrency_group,max_attempts) values($1,$2,$3,$2,$3,5)',[server,id,key]);
   }
   for(const [id,extra] of holdCases)await repo.append(record(`hold-${id}`,{createdAt:'2000-01-01T00:00:00.000Z',...extra}));
   for(const severity of ['debug','info','warning','error'])await repo.append(record(`hold-ordinary-${severity}`,{severity,createdAt:'2000-01-01T00:00:00.000Z'}));
   await repo.append(record('hold-known-ordinary-task',{createdAt:'2000-01-01T00:00:00.000Z',taskRunId:'hold-ordinary-task'}));
   await repo.append(record('hold-boundary',{createdAt:'2020-01-01T00:00:00.000Z'}));
   await repo.append(record('hold-recent',{createdAt:'2021-01-01T00:00:00.000Z'}));
   await pg.query("select novi_append_activity('away',$1::jsonb)",[JSON.stringify(record('hold-foreign-ordinary',{createdAt:'2000-01-01T00:00:00.000Z'}))]);
   assert.equal(await repo.prune('2020-01-01T00:00:00.000Z'),5);
   for(const [id] of holdCases)assert.equal(await scalar("select count(*)::integer as value from novi_activity_records where server_id='home' and id=$1",[`hold-${id}`]),1,id);
   assert.equal(await scalar("select count(*)::integer as value from novi_activity_records where id in ('hold-boundary','hold-recent','hold-foreign-ordinary')"),3);
   assert.equal(await repo.prune('2020-01-01T00:00:00.000Z'),0,'Repeated cleanup cannot remove protected records');
   for(const cutoff of [null,'infinity','2999-01-01T00:00:00.000Z'])await assert.rejects(repo.prune(cutoff),ActivityStorageError);
  });
  await t.test('outages fail closed and invalid storage modes do not use local authority',async()=>{
   unavailable=true;
   for(const operation of [()=>repo.list(),()=>repo.append(record('outage')),()=>repo.appendDiagnostics([diagnostic('outage')]),()=>repo.prune(new Date().toISOString())])await assert.rejects(operation,e=>e instanceof ActivityStorageError&&!e.message.includes('private'));
   unavailable=false;process.env.NOVI_ACTIVITY_STORE='typo';assert.throws(cloudActivityEnabled,ActivityStorageError);process.env.NOVI_ACTIVITY_STORE='supabase';process.env.NOVI_PLAYBACK_STORE='local';assert.throws(cloudActivityEnabled,ActivityStorageError);process.env.NOVI_PLAYBACK_STORE='supabase';
  });
  await t.test('browser roles cannot read activity or invoke any activity functions',async()=>{
   for(const role of ['anon','authenticated']){
    await pg.exec(`set role ${role}`);
    for(const sql of ["select * from novi_activity_records","select novi_append_activity('home','{}'::jsonb)","select novi_append_diagnostics('home','[]'::jsonb)","select novi_list_activity('home')","select novi_prune_activity('home',now())","select novi_sanitize_activity('{}'::jsonb)"])await assert.rejects(pg.exec(sql),e=>e.code==='42501');
    await pg.exec('reset role');
   }
   assert.equal(await scalar("select relrowsecurity as value from pg_class where relname='novi_activity_records'"),true);
  });
 }finally{globalThis.fetch=originalFetch;for(const key of keys){if(original[key]===undefined)delete process.env[key];else process.env[key]=original[key];}await pg.close();}
});

test('local-mode diagnostic budgets and artifact deduplication still work',async()=>{
 const original=process.env.NOVI_ACTIVITY_STORE;process.env.NOVI_ACTIVITY_STORE='local';
 const root=await mkdtemp(join(tmpdir(),'novi-local-activity-'));const db=createLocalD1(join(root,'local.sqlite3'));
 try{
  const repo=new D1ActivityRepository(db);
  assert.equal(await repo.appendDiagnostics([diagnostic('local-one'),diagnostic('local-two')]),2);
  assert.equal(await repo.appendDiagnostics([diagnostic('local-one')]),0);
  const session={id:'session-alice',userId:'alice',deviceId:'device',itemId:'item'};
  await recordArtifactDiagnostic(db,session,'init.mp4',200,5);await recordArtifactDiagnostic(db,session,'init.mp4',200,5);
  assert.equal((await repo.list({category:'playback-delivery'})).length,1);
  assert.equal((await repo.list({userId:'bob'})).length,0);
  assert.equal(await repo.prune('2000-01-01T00:00:00.000Z'),0);
 }finally{db.close();await rm(root,{recursive:true,force:true});if(original===undefined)delete process.env.NOVI_ACTIVITY_STORE;else process.env.NOVI_ACTIVITY_STORE=original;}
});

test('local activity cleanup enforces the same playback hold and preserves ordinary cutoffs',async()=>{
 const original=process.env.NOVI_ACTIVITY_STORE;process.env.NOVI_ACTIVITY_STORE='local';
 const root=await mkdtemp(join(tmpdir(),'novi-local-hold-'));const db=createLocalD1(join(root,'local.sqlite3'));
 try{
  const repo=new D1ActivityRepository(db);
  // append also initializes the local schema before creating task associations.
  await repo.append(record('ordinary-old',{createdAt:'2000-01-01T00:00:00.000Z'}));
  for(const [id,key] of [['hold-playback-task','playback.expire-sessions'],['hold-transcode-task','transcode.reconcile'],['hold-ordinary-task','metadata.refresh-stale']]){
   await db.prepare("insert into job_runs(id,task_key,idempotency_key,state,available_at,created_at,updated_at) values(?,?,?,'completed',?,?,?)").bind(id,key,id,'2000-01-01','2000-01-01','2000-01-01').run();
  }
  for(const [id,extra] of holdCases)await repo.append(record(`hold-${id}`,{createdAt:'2000-01-01T00:00:00.000Z',...extra}));
  await repo.append(record('ordinary-task',{taskRunId:'hold-ordinary-task',createdAt:'2000-01-01T00:00:00.000Z'}));
  await repo.append(record('boundary',{createdAt:'2020-01-01T00:00:00.000Z'}));
  await repo.append(record('recent',{createdAt:'2021-01-01T00:00:00.000Z'}));
  assert.equal(await repo.prune('2020-01-01T00:00:00.000Z'),2);
  const ids=new Set((await repo.list({limit:200})).map(r=>r.id));
  for(const [id] of holdCases)assert.ok(ids.has(`hold-${id}`),id);
  assert.ok(ids.has('boundary'));assert.ok(ids.has('recent'));
  assert.equal(await repo.prune('2020-01-01T00:00:00.000Z'),0);
 }finally{db.close();await rm(root,{recursive:true,force:true});if(original===undefined)delete process.env.NOVI_ACTIVITY_STORE;else process.env.NOVI_ACTIVITY_STORE=original;}
});
