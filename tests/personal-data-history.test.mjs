import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as core from '../public/offline-core.js';

test('fresh authenticated history ignores old test caches and durably retries failed saves', async () => {
 const previous = globalThis.localStorage; const values = new Map();
 const storage = {get length(){return values.size;},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 globalThis.localStorage=storage;
 const record={key:'movie:123',tvdbId:123,mediaType:'movie',name:'Movie',year:null,positionSeconds:20,durationSeconds:300,completed:false,watchedAt:'2026-10-13T00:00:00.000Z'};
 values.set('novi:watch-history:v1',JSON.stringify([record]));
 values.set(core.PROFILE_KEY,JSON.stringify({id:'alice'}));
 let fail=true, remote=[], sent=[];
 let source=readFileSync(new URL('../app/playback-history.ts',import.meta.url),'utf8');
 source=source.replace(/async function offlineCore\(\) \{[\s\S]*?\n\}/,'async function offlineCore() { return testCore; }');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const context={exports:{},require:()=>({ACCOUNT_CHANGED_EVENT:'account-change'}),testCore:core,localStorage:storage,window:{dispatchEvent(){},addEventListener(){},removeEventListener(){}},CustomEvent:class{},URLSearchParams,fetch:async(url,options)=>{
  if(options?.method==='PUT'){sent.push(JSON.parse(options.body));return new Response(null,{status:fail?503:200});}
  return Response.json({userId:'alice',items:remote});
 }};
 try {
  vm.runInNewContext(compiled,context);const history=context.exports;
  assert.equal(history.readPlaybackHistory().length,0);
  history.savePlaybackProgress(record,'/title/movie/123',20,300,false,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(core.load('alice','pending')[record.key].positionSeconds,20);
  assert.equal(sent[0].expectedUserId,'alice');
  assert.equal(history.readPlaybackHistory().length,1);
  // Cloud-authoritative empty results discard stale cache, but keep pending writes.
  assert.equal((await history.syncPlaybackHistory()).length,1);
  core.acknowledgeProgress(core.pendingSnapshot('alice'));
  assert.equal((await history.syncPlaybackHistory()).length,0);
  fail=false;history.savePlaybackProgress(record,'/title/movie/123',30,300,false,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(Object.keys(core.load('alice','pending')).length,0);
  values.set(core.PROFILE_KEY,JSON.stringify({id:'bob'}));
  assert.equal(history.readPlaybackHistory().length,0);
  assert.equal((await history.syncPlaybackHistory()).length,0); // wrong-owner response ignored
 } finally {globalThis.localStorage=previous;}
});
