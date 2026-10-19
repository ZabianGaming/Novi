import assert from 'node:assert/strict';import {test} from 'node:test';
import {applyResumeFences,resumeAllowed,resumeGeneration} from '../public/resume-core.js';
import {pendingSnapshot,queueProgress} from '../public/offline-core.js';
test('R21 two-device fencing scrubs video/audio/file caches, rejects stale pending data and preserves viewing contributions',()=>{
 const saved={localStorage:globalThis.localStorage,window:globalThis.window};const values=new Map();globalThis.window=new EventTarget();globalThis.localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
 const record={key:'movie:123',tvdbId:123,mediaType:'movie',name:'Movie',watchedAt:'2026-10-18T12:00:00Z',positionSeconds:100,durationSeconds:300,completed:false};
 const book={bookId:'OL123W',positionSeconds:200,chapterIndex:2,updatedAt:record.watchedAt};
 try{
  queueProgress('alice',record);queueProgress('bob',record);
  values.set('novi:watch-history:v2:alice',JSON.stringify([record]));values.set('novi:watch-history:v2:bob',JSON.stringify([record]));
  values.set('novi:offline:alice:known-progress:v2',JSON.stringify({[record.key]:record}));values.set('novi:offline:alice:library:v2',JSON.stringify({[record.key]:record}));
  values.set('novi:offline:alice:files:v2',JSON.stringify({file:{positionSeconds:100,watchedAt:record.watchedAt,context:record}}));
  values.set('novi:listening-outbox:v1:alice:old',JSON.stringify(book));values.set('novi:listening-cache:v1:alice:OL123W',JSON.stringify(book));
  values.set('novi:viewing-outbox:v1:alice:history','{"original":"viewing"}');values.set('novi:watch-time-outbox:v1:alice:time','{"original":"time"}');
  applyResumeFences('alice',[{key:record.key,generation:1,expiredAt:record.watchedAt},{key:'book:OL123W',generation:1,expiredAt:record.watchedAt}]);
  assert.deepEqual(JSON.parse(values.get('novi:watch-history:v2:alice')),[]);assert.equal(pendingSnapshot('alice').storageKeys.length,0);assert.equal(pendingSnapshot('bob').storageKeys.length,1);
  for(const key of ['novi:listening-outbox:v1:alice:old','novi:listening-cache:v1:alice:OL123W'])assert.equal(values.has(key),false);
  const file=JSON.parse(values.get('novi:offline:alice:files:v2')).file;assert.equal(file.positionSeconds,undefined);assert.equal(file.context.positionSeconds,undefined);assert.equal(file.context.resumeGeneration,1);assert.equal(file.context.name,'Movie');
  assert.equal(values.get('novi:viewing-outbox:v1:alice:history'),'{"original":"viewing"}');assert.equal(values.get('novi:watch-time-outbox:v1:alice:time'),'{"original":"time"}');
  queueProgress('alice',{...record,watchedAt:'2099-01-01T00:00:00Z'});assert.equal(pendingSnapshot('alice').storageKeys.length,0);
  queueProgress('alice',{...record,resumeGeneration:1});assert.equal(pendingSnapshot('alice').storageKeys.length,1);
  applyResumeFences('alice',[{key:record.key,generation:0}]);assert.equal(resumeGeneration('alice',record.key),1);assert.equal(pendingSnapshot('alice').storageKeys.length,1);
  applyResumeFences('alice',[{key:record.key,generation:2}]);assert.equal(resumeAllowed('alice',{...record,resumeGeneration:1}),false);assert.equal(pendingSnapshot('alice').storageKeys.length,0);
  assert.equal(resumeAllowed('bob',record),true);
 }finally{Object.assign(globalThis,saved)}
});
