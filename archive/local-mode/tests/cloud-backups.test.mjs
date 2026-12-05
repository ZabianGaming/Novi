import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import { freshPGlite } from './fixtures/pglite.mjs';
import {createLocalD1} from '../services/local-d1.mjs';
import {BackupService} from '../modules/backups/service.ts';
import {BackupStorageError,cloudBackupsEnabled} from '../modules/backups/cloud-store.ts';
import {ensureNoviSchema} from '../modules/persistence.ts';

test('cloud backup metadata stays authoritative while contents remain worker-local',async t=>{
 const keys=['NOVI_BACKUP_STORE','SUPABASE_URL','SUPABASE_SECRET_KEY','NOVI_SERVER_ID'];const original=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const originalFetch=globalThis.fetch;
 Object.assign(process.env,{NOVI_BACKUP_STORE:'supabase',SUPABASE_URL:'https://backups.example.test',SUPABASE_SECRET_KEY:'test-service',NOVI_SERVER_ID:'home'});
 const root=await mkdtemp(join(tmpdir(),'novi-cloud-backups-'));const a=createLocalD1(join(root,'a.sqlite3'));const b=createLocalD1(join(root,'b.sqlite3'));const pg=freshPGlite();
 let unavailable=false;let loseRegistrationResponse=false;
 const scalar=async(sql,args=[]) => (await pg.query(sql,args)).rows[0]?.value;
 const service=new BackupService(a);const other=new BackupService(b);const noLocal=new BackupService({prepare(){throw Error('Unexpected local backup metadata read');}});
 try{
  await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  const sql=await readFile(new URL('../supabase/migrations/202610170011_backup_metadata.sql',import.meta.url),'utf8');await pg.exec(sql);await pg.exec(sql);await pg.exec('set role service_role');
  await ensureNoviSchema(a);await a.prepare("insert into server_settings(key,value,updated_at) values('private-fixture','local-content-must-not-upload','now')").run();
  globalThis.fetch=async(input,init)=>{
   const request=new Request(input,init);const url=new URL(request.url);assert.equal(url.origin,'https://backups.example.test');assert.equal(request.headers.get('apikey'),'test-service');
   if(unavailable)return Response.json({message:'private backend token=secret'},{status:503});
   const name=url.pathname.split('/').at(-1);assert.ok(['novi_register_backup','novi_list_backups','novi_verify_backup','novi_prune_backups'].includes(name));
   const body=await request.json();assert.equal(body.p_server_id,process.env.NOVI_SERVER_ID);assert.doesNotMatch(JSON.stringify(body),/local-content-must-not-upload|payload_json|payloadJson/);
   const entries=Object.entries(body);const args=entries.map(([,v])=>v!==null&&typeof v==='object'?JSON.stringify(v):v);const params=entries.map(([k],i)=>{assert.match(k,/^p_[a-z_]+$/);return `${k}=>$${i+1}`;});
   try{const data=await scalar(`select public.${name}(${params.join(',')}) as value`,args);if(loseRegistrationResponse&&name==='novi_register_backup')return Response.json({message:'lost after commit'},{status:503});return Response.json(data??null);}catch{return Response.json({message:'private SQL error'},{status:400});}
  };
  let backup;
  await t.test('create publishes metadata after durable content and does not copy payloads or legacy rows',async()=>{
   backup=await service.create('manual','owner');assert.equal(backup.state,'verified');assert.equal(backup.createdBy,'owner');assert.equal(backup.storageScope,'local-worker-only');
   assert.ok(backup.excludedCloudStores.includes('BACKUP'));
   assert.equal((await a.prepare('select count(*) as n from backups').first()).n,0);
   const payload=await service.download(backup.id);assert.equal(payload.verified,true);assert.match(payload.payloadJson,/local-content-must-not-upload/);
   assert.equal(new TextEncoder().encode(payload.payloadJson).length,backup.sizeBytes);
   assert.deepEqual((await noLocal.list()).map(r=>r.id),[backup.id]);assert.equal((await new BackupService().get(backup.id)).id,backup.id);
  });
  await t.test('other workers see history but cannot mark missing contents corrupt or download a foreign snapshot',async()=>{
   assert.equal((await other.list())[0].id,backup.id);
   for(const operation of [()=>other.download(backup.id),()=>other.verify(backup.id),()=>new BackupService().download(backup.id)])await assert.rejects(operation,e=>e.code==='backup_payload_unavailable');
   assert.equal((await service.get(backup.id)).state,'verified');
   assert.equal((await other.verify(`backup_${'0'.repeat(32)}`)),null);
  });
  await t.test('checksum verification uses cloud authority and detects tampered local contents',async()=>{
   assert.equal((await service.verify(backup.id)).verified,true);
   const payload=await service.download(backup.id);
   await a.prepare("update backup_payloads set payload_json='{}' where id=?").bind(backup.id).run();
   assert.equal((await service.verify(backup.id)).state,'corrupt');assert.equal((await noLocal.get(backup.id)).verifiedAt,null);
   await a.prepare('update backup_payloads set payload_json=? where id=?').bind(payload.payloadJson,backup.id).run();assert.equal((await service.verify(backup.id)).state,'verified');
  });
  await t.test('server isolation applies even when a local database holds another server contents',async()=>{
   process.env.NOVI_SERVER_ID='away';assert.deepEqual(await service.list(),[]);assert.equal(await service.download(backup.id),null);
   const away=await service.create('away','owner');assert.notEqual(away.storageId,backup.storageId);process.env.NOVI_SERVER_ID='home';assert.equal(await service.get(away.id),null);
  });
  await t.test('metadata registration is immutable and cannot accept snapshot contents',async()=>{
   const metadata={id:backup.id,storageId:backup.storageId,formatVersion:backup.formatVersion,checksum:backup.checksum,sizeBytes:backup.sizeBytes,reason:backup.reason,storageScope:'local-worker-only',excludedCloudStores:backup.excludedCloudStores,createdBy:backup.createdBy,createdAt:backup.createdAt};
   await pg.query("select novi_register_backup('home',$1::jsonb)",[JSON.stringify(metadata)]);
   await assert.rejects(pg.query("select novi_register_backup('home',$1::jsonb)",[JSON.stringify({...metadata,checksum:'0'.repeat(64)})]));
   await assert.rejects(pg.query("select novi_register_backup('home',$1::jsonb)",[JSON.stringify({...metadata,payloadJson:'private'})]));
  });
  await t.test('pruning affects only this worker metadata and exact confirmed local contents',async()=>{
   const remote=await other.create('other-worker');
   await service.create('a2');await service.create('a3');await service.create('a4');
   const before=(await a.prepare("select count(*) as n from backup_payloads where server_id='home'").first()).n;
   assert.equal(await service.prune(2),2);
   assert.equal((await a.prepare("select count(*) as n from backup_payloads where server_id='home'").first()).n,before-2);
   assert.equal((await other.get(remote.id)).state,'verified');assert.equal((await other.download(remote.id)).verified,true);
   assert.equal(await scalar("select count(*)::integer as value from novi_backup_metadata where server_id='away'"),1);
  });
  await t.test('outages never use legacy metadata, delete contents or permit restore',async()=>{
   const retained=(await service.list()).find(r=>r.storageId===backup.storageId);
   const before=(await a.prepare('select count(*) as n from backup_payloads').first()).n;
   unavailable=true;
   for(const operation of [()=>service.list(),()=>service.get(retained.id),()=>service.verify(retained.id),()=>service.prune(2),()=>service.create('outage')])await assert.rejects(operation,e=>e instanceof BackupStorageError&&!e.message.includes('private'));
   assert.ok((await a.prepare('select count(*) as n from backup_payloads').first()).n>=before);
   await assert.rejects(service.restore(retained.id),e=>e.code==='cloud_restore_requires_reconciliation');unavailable=false;
  });
  await t.test('a lost registration response retains contents for metadata that already committed',async()=>{
   loseRegistrationResponse=true;await assert.rejects(service.create('lost-response'),BackupStorageError);loseRegistrationResponse=false;
   const row=(await service.list()).find(r=>r.reason==='lost-response');assert.ok(row);assert.equal((await service.download(row.id)).verified,true);
  });
  await t.test('browser roles cannot read metadata or invoke backup operations',async()=>{
   for(const role of ['anon','authenticated']){await pg.exec(`set role ${role}`);for(const query of ["select * from novi_backup_metadata","select novi_list_backups('home')","select novi_register_backup('home','{}'::jsonb)","select novi_verify_backup('home','x',gen_random_uuid(),'x',true)","select novi_prune_backups('home',gen_random_uuid(),2)"])await assert.rejects(pg.exec(query),e=>e.code==='42501');await pg.exec('reset role');}
   assert.equal(await scalar("select relrowsecurity as value from pg_class where relname='novi_backup_metadata'"),true);
   process.env.NOVI_BACKUP_STORE='invalid';assert.throws(cloudBackupsEnabled,BackupStorageError);process.env.NOVI_BACKUP_STORE='supabase';
  });
 }finally{globalThis.fetch=originalFetch;for(const k of keys){if(original[k]===undefined)delete process.env[k];else process.env[k]=original[k];}a.close();b.close();await pg.close();await rm(root,{recursive:true,force:true});}
});
