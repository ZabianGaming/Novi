import assert from "node:assert/strict";
import { test } from "node:test";
import { createViewingTracker, pendingViewings, flushViewingHistory, queueViewing, attachViewingTracker, recordManualViewing } from "../public/viewing-history-core.js";
import { queueProgress, pendingSnapshot } from "../public/offline-core.js";
import { syncOfflineProgress } from "../public/offline-sync.js";
const context={mediaType:"movie",tvdbId:123,name:"Example",playbackHref:"https://private",positionSeconds:75};
const at="2026-10-17T12:00:00Z";

test("viewing collector preserves repeats, handoffs, offline dates and immutable acknowledgments",async t=>{
 const saved={fetch:globalThis.fetch,localStorage:globalThis.localStorage,window:globalThis.window,document:globalThis.document};
 const values=new Map();globalThis.localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
 globalThis.window=new EventTarget();globalThis.document=new EventTarget();values.set("novi:offline:profile:v2",JSON.stringify({id:"alice"}));
 let latest=null,offline=false,currentOwner="alice",onWrite=null;const sent=[];
 globalThis.fetch=async(url,options={})=>{
  if(offline)throw new TypeError("Offline");
  if(url.includes("/auth/session"))return Response.json({user:{id:currentOwner}});
  if(options.method==="POST"){
   const body=JSON.parse(options.body);if(body.expectedUserId!==currentOwner)return Response.json({}, {status:409});
   sent.push(...body.items);if(onWrite)onWrite();return Response.json({saved:body.items.length});
  }
  return Response.json({userId:currentOwner,items:latest?[latest]:[]});
 };
 try{
  await t.test("metadata alone records nothing; actual play creates a compact no-position record",async()=>{
   const tracker=createViewingTracker(context);await tracker.ready;assert.equal(pendingViewings("alice").length,0);
   tracker.observe(false,at);const row=pendingViewings("alice")[0].item;latest=row;
   assert.equal(row.firstObservedAt,at);assert.equal(JSON.stringify(row).includes("position"),false);assert.equal(JSON.stringify(row).includes("https"),false);
   assert.equal(await tracker.flush(),true);assert.equal(pendingViewings("alice").length,0);
  });
  await t.test("another device resumes the known incomplete ID, while completion and restart preserve repeats",async()=>{
   const tracker=createViewingTracker(context);await tracker.ready;tracker.observe(false,"2026-10-17T12:10:00Z");
   assert.equal(pendingViewings("alice")[0].item.viewingId,latest.viewingId);
   tracker.finish("2026-10-17T12:20:00Z");tracker.finish("2026-10-17T12:20:00Z");assert.equal(pendingViewings("alice").length,1);
   latest=pendingViewings("alice")[0].item;tracker.observe(false,"2026-10-17T13:00:00Z");assert.equal(pendingViewings("alice").length,2);
   assert.notEqual(pendingViewings("alice")[1].item.viewingId,latest.viewingId);
   const restart=createViewingTracker(context,{restart:true});await restart.ready;restart.observe(false,"2026-10-17T14:00:00Z");assert.equal(pendingViewings("alice").length,3);
   await flushViewingHistory("alice");
  });
  await t.test("offline repeats are not collapsed by the newer-resume rule; failed or racing saves stay queued",async()=>{
   offline=true;const one=createViewingTracker(context,{restart:true});await one.ready;one.observe(false,at);one.finish("2026-10-17T12:30:00Z");
   const two=createViewingTracker(context,{restart:true});await two.ready;two.observe(false,"2026-10-17T15:00:00Z");assert.equal(pendingViewings("alice").length,2);
   assert.equal(await flushViewingHistory("alice"),false);assert.equal(pendingViewings("alice").length,2);
   offline=false;let raced=false;onWrite=()=>{if(!raced){raced=true;two.observe(false,"2026-10-17T15:10:00Z")}};
   await flushViewingHistory("alice");assert.equal(pendingViewings("alice").length,1);onWrite=null;await flushViewingHistory("alice");
   assert.ok(sent.some(row=>row.firstObservedAt===at));
  });
  await t.test("account swaps never acknowledge another account and manual marks remain explicit",async()=>{
   recordManualViewing(context,"alice");assert.equal(pendingViewings("alice")[0].item.origin,"manual");
   currentOwner="bob";assert.equal(await flushViewingHistory("alice"),false);assert.equal(pendingViewings("alice").length,1);
   assert.equal(pendingViewings("bob").length,0);currentOwner="alice";await flushViewingHistory("alice");
  });
  await t.test("a late prefetch cannot rewrite an already-recorded viewing identity",async()=>{
   const oldFetch=globalThis.fetch;let resolve;globalThis.fetch=()=>new Promise(done=>{resolve=done});
   const tracker=createViewingTracker(context,{owner:"alice"});tracker.observe(false,at);const id=pendingViewings("alice")[0].item.viewingId;
   resolve(Response.json({userId:"alice",items:[{...latest,completed:false}]}));await tracker.ready;
   tracker.observe(false,"2026-10-17T12:01:00Z");assert.equal(pendingViewings("alice")[0].item.viewingId,id);
   globalThis.fetch=oldFetch;await tracker.flush();
  });
  await t.test("native playing/time/ended listeners ignore paused seeks and retain one book ID across chapters",async()=>{
   const media=new EventTarget();Object.assign(media,{currentTime:0,duration:100,paused:true,seeking:false,readyState:4});
   const tracker=createViewingTracker({mediaType:"book",bookId:"OL123W",name:"Book",author:"Author"},{owner:"alice",restart:true});await tracker.ready;
   let lastChapter=false;const detach=attachViewingTracker(media,tracker,{completed:()=>lastChapter,finishOnEnded:()=>lastChapter});
   media.dispatchEvent(new Event("timeupdate"));media.dispatchEvent(new Event("ended"));assert.equal(pendingViewings("alice").length,0);
   media.paused=false;media.dispatchEvent(new Event("playing"));const id=pendingViewings("alice")[0].item.viewingId;
   media.dispatchEvent(new Event("ended"));media.dispatchEvent(new Event("playing"));assert.equal(pendingViewings("alice")[0].item.viewingId,id);
   lastChapter=true;media.dispatchEvent(new Event("ended"));assert.equal(pendingViewings("alice")[0].item.completed,true);detach();await tracker.flush();await flushViewingHistory("alice");
   const matched=createViewingTracker(context,{owner:"alice",restart:true});await matched.ready;
   const detachMatched=attachViewingTracker(media,matched,{alreadyPlaying:true});assert.equal(pendingViewings("alice").length,1);
   media.dispatchEvent(new Event("ended"));assert.equal(pendingViewings("alice")[0].item.completed,true);detachMatched();await matched.flush();
  });
  await t.test("old completed uploads do not erase a newer active pointer",()=>{
   const a={...latest,viewingId:crypto.randomUUID(),completed:false,lastObservedAt:"2026-10-17T16:00:00Z"};queueViewing("alice",a);
   queueViewing("alice",{...latest,completed:true,lastObservedAt:"2026-10-17T12:00:00Z"});
   assert.equal(JSON.parse(values.get("novi:viewing-active:v1:alice:movie:123")).viewingId,a.viewingId);
  });
  await t.test("offline history sync succeeds even when a newer desktop resume supersedes the queued position",async()=>{
   await flushViewingHistory("alice");
   const oldFetch=globalThis.fetch;let progressWrites=0;const historyStart=sent.length;
   const progress={key:"movie:123",tvdbId:123,mediaType:"movie",name:"Example",positionSeconds:75,durationSeconds:1000,completed:false,watchedAt:at};
   queueProgress("alice",progress);const tracker=createViewingTracker(context,{owner:"alice",restart:true});await tracker.ready;tracker.observe(false,at);
   globalThis.fetch=async(url,options={})=>{
    if(url.includes("/playback/progress")&&!options.method)return Response.json({userId:"alice",items:[{...progress,watchedAt:"2026-10-18T00:00:00Z",positionSeconds:500}]});
    if(url.endsWith("/progress/bulk")){progressWrites++;return Response.json({});}
    return oldFetch(url,options);
   };
   try{await syncOfflineProgress("alice");assert.equal(progressWrites,0);assert.equal(pendingViewings("alice").length,0);assert.equal(Object.keys(pendingSnapshot("alice").items).length,0);assert.equal(sent[historyStart].firstObservedAt,at)}
   finally{globalThis.fetch=oldFetch}
  });
 }finally{await flushViewingHistory("alice");Object.assign(globalThis,saved)}
});
