import * as progressRecord from "../modules/playback/progress-record.ts";
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as core from '../public/offline-core.js';
import * as policy from '../modules/playback/progress-policy.ts';
import * as resumeCore from '../public/resume-core.js';

test('online episode watched status loads and persists when offline modules cannot initialize', async () => {
 const previous=globalThis.localStorage, values=new Map([['novi:offline:profile:v2',JSON.stringify({id:'alice'})]]);
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 globalThis.localStorage=storage;
 const episode={key:'series:42:s1:e2',mediaType:'series',tvdbId:42,name:'Series',year:null,seasonNumber:1,episodeNumber:2,completed:true,positionSeconds:0,durationSeconds:0,watchedAt:'2026-11-02T00:00:00Z'};
 let remote=[episode], notifications=0, loads=0, rejectWrites=false;const sent=[];
 const compiled=ts.transpileModule(readFileSync(new URL('../app/playback-history.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const context={exports:{},require:path=>path.includes('progress-record')?progressRecord:path.includes('resume-core')?resumeCore:path.includes('progress-policy')?policy:path.includes('offline-modules')?{loadOfflineModules:async()=>{loads++;throw new Error('Unsupported offline module');}}:{ACCOUNT_CHANGED_EVENT:'account-change',recordManualViewing(){}},localStorage:storage,window:{dispatchEvent(){notifications++;},addEventListener(){},removeEventListener(){}},CustomEvent:class{},URLSearchParams,fetch:async(_url,options)=>{
   if(options?.method==='PUT'){const body=JSON.parse(options.body);sent.push(body);if(rejectWrites)return new Response(null,{status:503});remote=[...body.items,...remote.filter(item=>!body.removedKeys.includes(item.key)&&!body.items.some(next=>next.key===item.key))];return Response.json({resumeStates:[]});}
   return Response.json({userId:'alice',items:remote});
 }};
 try{
   vm.runInNewContext(compiled,context);const history=context.exports;
   assert.equal((await history.syncPlaybackHistory())[0].completed,true);
   assert.equal(history.readPlaybackHistory()[0].key,episode.key);
   assert.equal(await history.setPlaybackWatched(episode,false),true);
   assert.equal((await history.syncPlaybackHistory()).length,0);
   assert.equal(await history.setPlaybackWatched(episode,true),true);
   assert.equal((await history.syncPlaybackHistory())[0].completed,true);
   rejectWrites=true;assert.equal(await history.setPlaybackWatched(episode,false),false);assert.equal((await history.syncPlaybackHistory())[0].completed,true,'a failed unwatch must not erase server status');
   assert.ok(sent.every(body=>body.expectedUserId==='alice'));assert.ok(loads>0);assert.ok(notifications>0);
 }finally{globalThis.localStorage=previous;}
});

test('fresh authenticated history ignores old test caches and durably retries failed saves', async () => {
 const previous = globalThis.localStorage; const values = new Map();
 const storage = {get length(){return values.size;},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 globalThis.localStorage=storage;
 const record={key:'movie:123',tvdbId:123,mediaType:'movie',name:'Movie',year:null,positionSeconds:75,durationSeconds:300,completed:false,watchedAt:'2026-10-13T00:00:00.000Z'};
 values.set('novi:watch-history:v1',JSON.stringify([record]));
 values.set(core.PROFILE_KEY,JSON.stringify({id:'alice'}));
 let fail=true, remote=[], sent=[], reads=0;
 let source=readFileSync(new URL('../app/playback-history.ts',import.meta.url),'utf8');
 source=source.replace(/async function offlineCore\(\) \{[\s\S]*?\n\}/,'async function offlineCore() { return testCore; }');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const context={exports:{},require:path=>path.includes('progress-record')?progressRecord:path.includes('resume-core')?resumeCore:path.includes('progress-policy')?policy:({ACCOUNT_CHANGED_EVENT:'account-change'}),testCore:core,localStorage:storage,window:{dispatchEvent(){},addEventListener(){},removeEventListener(){}},CustomEvent:class{},URLSearchParams,fetch:async(url,options)=>{
  if(options?.method==='PUT'){sent.push(JSON.parse(options.body));return new Response(null,{status:fail?503:200});}
  reads++;return Response.json({userId:'alice',items:remote});
 }};
 try {
  vm.runInNewContext(compiled,context);const history=context.exports;
  assert.equal(history.readPlaybackHistory().length,0);
  for (const position of [0, 5, 59.99]) history.savePlaybackProgress(record,'/title/movie/123',position,300,false,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent.length,0);
  assert.equal(Object.keys(core.load('alice','pending')).length,0);
  history.savePlaybackProgress(record,'/title/movie/123',75,300,false,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(core.load('alice','pending')[record.key].positionSeconds,75);
  assert.equal(sent[0].expectedUserId,'alice');
  assert.equal(history.readPlaybackHistory().length,1);
  history.savePlaybackProgress(record,'/title/movie/123',5,300,false,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(history.readPlaybackHistory()[0].positionSeconds,75, 'brief replay must not overwrite meaningful progress');
  // Cloud-authoritative empty results discard stale cache, but keep pending writes.
  assert.equal((await history.syncPlaybackHistory()).length,1);
  core.acknowledgeProgress(core.pendingSnapshot('alice'));
  assert.equal((await history.syncPlaybackHistory()).length,0);
  remote=[{...record,positionSeconds:5}];
  assert.equal((await history.syncPlaybackHistory()).length,0, 'legacy short previews stay out of cloud-backed history');
  remote=[];
  fail=false;history.savePlaybackProgress(record,'/title/movie/123',85,300,false,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(Object.keys(core.load('alice','pending')).length,0);
  history.savePlaybackProgress(record,'/title/movie/123',269.9,300);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(history.readPlaybackHistory()[0].completed,false);
  history.savePlaybackProgress(record,'/title/movie/123',270,300);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(history.readPlaybackHistory()[0].completed,true);
  const beforeSnapshot=reads;
  await history.syncPlaybackHistory({userId:'alice',items:[{...record,positionSeconds:90}],readStartedAt:Date.now()+1});
  assert.equal(reads,beforeSnapshot,'reuse the authenticated offline-sync history without a second GET');
  assert.equal(history.readPlaybackHistory()[0].positionSeconds,90);
  await history.syncPlaybackHistory({userId:'alice',items:[],readStartedAt:0});
  assert.equal(history.readPlaybackHistory()[0].positionSeconds,90,'older sync snapshots cannot erase newer local history');
  await history.syncPlaybackHistory({userId:'bob',items:[],readStartedAt:Date.now()+1});
  assert.equal(history.readPlaybackHistory()[0].positionSeconds,90,'another account snapshot cannot alter this cache');
  values.set(`${history.HISTORY_KEY}:alice`,JSON.stringify([{...record,accountId:'alice',positionSeconds:100,watchedAt:new Date(Date.now()+100).toISOString()}]));
  await history.syncPlaybackHistory({userId:'alice',items:[],readStartedAt:Date.now()+1});
  assert.equal(history.readPlaybackHistory()[0].positionSeconds,100,'a newer save from another tab survives the older snapshot');
  values.set(core.PROFILE_KEY,JSON.stringify({id:'bob'}));
  assert.equal(history.readPlaybackHistory().length,0);
  assert.equal((await history.syncPlaybackHistory()).length,0); // wrong-owner response ignored
 } finally {globalThis.localStorage=previous;}
});
