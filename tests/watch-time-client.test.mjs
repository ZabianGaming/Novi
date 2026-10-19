import assert from "node:assert/strict";
import { test } from "node:test";
import { attachWatchMeasurement, pendingWatchTime, queueWatchTime, flushWatchTime } from "../public/watch-time-core.js";
import { createViewingTracker } from "../public/viewing-history-core.js";

test("watch-time measures confirmed elapsed playback, excludes seeks/stalls/suspension and seals before shutdown",async t=>{
 const saved={window:globalThis.window,document:globalThis.document};globalThis.window=new EventTarget();globalThis.document=new EventTarget();
 try{
  let mono=0,wall=Date.parse("2026-10-17T12:00:00Z");const rows=[];
  const media=Object.assign(new EventTarget(),{paused:true,seeking:false,readyState:4,currentTime:2400,playbackRate:1});
  const collector=attachWatchMeasurement(media,(start,end)=>rows.push([Date.parse(start),Date.parse(end)]),{mono:()=>mono,wall:()=>wall});
  const event=name=>media.dispatchEvent(new Event(name));
  const step=(ms,movement=ms/1000*media.playbackRate)=>{mono+=ms;wall+=ms;media.currentTime+=movement;event("timeupdate")};
  const seconds=()=>rows.reduce((sum,[start,end])=>sum+(end-start)/1000,0);
  await t.test("preload/resume offset and paused seeks add nothing; normal playback adds elapsed time",()=>{
   step(1000);media.currentTime=4000;event("seeked");step(1000);assert.equal(seconds(),0);
   media.paused=false;event("playing");step(1000);step(1000);media.paused=true;event("pause");assert.equal(seconds(),2);
  });
  await t.test("buffering, stopped time and skipped sections add zero",()=>{
   step(60000);media.paused=false;event("playing");step(1000);event("waiting");step(15000,0);event("playing");
   media.seeking=true;event("seeking");step(500,600);media.seeking=false;event("seeked");step(1000);event("stalled");step(8000,0);step(1000);media.paused=true;event("pause");assert.equal(seconds(),5);
  });
  await t.test("speed changes count real seconds; rewatches count again",()=>{
   media.paused=false;event("playing");step(1000);media.playbackRate=2;event("ratechange");step(1000,2);step(1000,2);
   media.seeking=true;event("seeking");media.currentTime=0;media.seeking=false;event("seeked");step(1000,2);event("ended");assert.equal(seconds(),9);
  });
  await t.test("unobserved gaps, implausible jumps and wall-clock changes are not backfilled",()=>{
   event("playing");step(20000);step(1000,500);wall+=3600000;step(1000);step(1000,2);event("pause");assert.equal(seconds(),10);
  });
  await t.test("visibility seals observed samples; closing cannot invent a trailing interval",()=>{
   event("playing");step(1000,2);document.dispatchEvent(new Event("visibilitychange"));assert.equal(seconds(),11);
   step(1000,2);window.dispatchEvent(new Event("pagehide"));assert.equal(seconds(),12);step(60000);collector.dispose();assert.equal(seconds(),12);
   assert.ok(rows.every(([start,end])=>end-start<=15000));
  });
  await t.test("fractional monotonic samples remain contiguous across sealed segments",()=>{
   const records=[];let tick=0;const base=Date.parse("2026-10-17T15:00:00Z");
   const sampleMedia=Object.assign(new EventTarget(),{paused:false,seeking:false,readyState:4,currentTime:0,playbackRate:1});
   const sample=attachWatchMeasurement(sampleMedia,(start,end)=>records.push([start,end]),{mono:()=>tick,wall:()=>base+Math.floor(tick)});
   sample.start();for(let i=0;i<200;i++){tick+=333.333;sampleMedia.currentTime=tick/1000;sampleMedia.dispatchEvent(new Event("timeupdate"));}sample.dispose();
   assert.ok(records.length>5);for(let i=1;i<records.length;i++)assert.equal(records[i][0],records[i-1][1]);
  });
 }finally{Object.assign(globalThis,saved)}
});

test("measured outbox preserves offline dates, account ownership and writes arriving during an acknowledgment",async()=>{
 const saved={localStorage:globalThis.localStorage,window:globalThis.window,fetch:globalThis.fetch};const values=new Map();
 globalThis.localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};globalThis.window=new EventTarget();
 let owner="alice",offline=true,onWrite=null;const sent=[];
 globalThis.fetch=async(url,options={})=>{
  if(offline)throw new Error("offline");
  if(options.method==="POST"){const body=JSON.parse(options.body);if(body.expectedUserId!==owner)return new Response("",{status:409});if(url.endsWith("watch-time")){sent.push(...body.items);onWrite?.();}return Response.json({saved:body.items.length});}
  return Response.json({userId:owner,items:[]});
 };
 try{
  const tracker=createViewingTracker({mediaType:"movie",tvdbId:123,name:"Example"},{owner:"alice",restart:true});await tracker.ready;
  tracker.observe(false,"2026-10-17T12:00:00.001Z");tracker.measure("2026-10-17T12:00:00Z","2026-10-17T12:00:05Z");
  const first=pendingWatchTime("alice")[0].item;assert.equal(first.startedAt,"2026-10-17T12:00:00Z");assert.equal(first.viewing.firstObservedAt,first.startedAt);assert.equal(JSON.stringify(first).includes("position"),false);
  assert.equal(await tracker.flush(),false);assert.equal(pendingWatchTime("alice").length,1);
  offline=false;owner="bob";assert.equal(await flushWatchTime("alice"),false);assert.equal(pendingWatchTime("bob").length,0);
  owner="alice";onWrite=()=>{tracker.measure("2026-10-17T12:00:05Z","2026-10-17T12:00:10Z");onWrite=null};await flushWatchTime("alice");
  assert.equal(pendingWatchTime("alice").length,1);assert.equal(pendingWatchTime("alice")[0].item.sequence,2);await tracker.flush();assert.equal(pendingWatchTime("alice").length,0);
  queueWatchTime("alice",first);queueWatchTime("alice",{...first,endedAt:"2026-10-17T12:00:09Z"});assert.equal(pendingWatchTime("alice")[0].item.endedAt,first.endedAt);await tracker.flush();
  tracker.finish("2026-10-17T12:00:10Z");tracker.observe(false,"2026-10-17T13:00:00Z");tracker.measure("2026-10-17T13:00:00Z","2026-10-17T13:00:01Z");
  const repeat=pendingWatchTime("alice")[0].item;assert.notEqual(repeat.viewing.viewingId,first.viewing.viewingId);assert.notEqual(repeat.streamId,first.streamId);assert.equal(repeat.sequence,1);await tracker.flush();
  assert.equal(sent[0].startedAt,first.startedAt);
 }finally{Object.assign(globalThis,saved)}
});
