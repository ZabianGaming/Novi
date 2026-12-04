import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { supabaseFixture } from "./fixtures/supabase.mjs";
import { SourceSuccessTracker } from "../app/watch/source-success.ts";
import { playbackDeviceKey, saveVersionSuccess, successfulVersions } from "../modules/acquisition/version-success.ts";
import { saveVersions } from "../modules/acquisition/version-store.ts";
import { validSourceSuccess } from "../modules/playback/source-success.ts";
import { validatePlaybackDiagnostics } from "../modules/playback/client-diagnostics.ts";
import { installPlaybackDiagnostics } from "../app/watch/diagnostics.ts";
import vm from "node:vm";
import ts from "typescript";
const scope="a".repeat(64), device="b".repeat(64), item="item_movie_tvdb_1", hash=n=>n.toString(16).padStart(40,"0");
const sample=seconds=>({position:200+seconds,decodedFrames:100+seconds*24,droppedFrames:0,paused:false,ended:false,seeking:false,readyState:4});

test("server derives source identity and account/profile scope; ignores forged, changed-account or young sessions",async()=>{
 let account=scope, source={provider:"torbox",item_id:item,provider_key:"10:2"}, saved=[], lookedUp=0;
 const deps={
  "../media-sources/cloud-store.ts":{sourceRecord:async()=>source},
  "../torbox/client.ts":{TorBoxClient:class{async getDownload(id){assert.equal(id,10);lookedUp++;return {ready:true,hash:hash(3),files:[{id:2}]};}}},
  "../acquisition/version-store.ts":{versionAccountScope:async()=>account},
  "../acquisition/version-success.ts":{saveVersionSuccess:async(...args)=>saved.push(args)},
 };
 const context={exports:{},Date,require:name=>deps[name]??{}};
 vm.runInNewContext(ts.transpileModule(await readFile(new URL("../modules/playback/source-success.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 const session={id:"session-one",sourceId:"source-one",itemId:item,createdAt:new Date(Date.now()-90_000).toISOString(),plan:{signature:"torbox-direct:session-one",sourcePreparation:{accountScope:scope,deviceKey:device}}};
 const events=[{event:"source-success",detail:{...sample(70),elapsedMs:70000,playedSeconds:60,playedFrames:1440,droppedFramesDelta:0,visibility:"visible",hash:hash(9)}}];
 await context.exports.recordSourceSuccess(undefined,session,events);
 assert.deepEqual(saved[0],[undefined,scope,item,device,hash(3)]);
 account="c".repeat(64);await context.exports.recordSourceSuccess(undefined,session,events);assert.equal(lookedUp,1);
 account=scope;source={...source,item_id:"item_movie_tvdb_2"};await context.exports.recordSourceSuccess(undefined,session,events);assert.equal(lookedUp,1);
 source={...source,item_id:item};await context.exports.recordSourceSuccess(undefined,{...session,createdAt:new Date().toISOString()},events);assert.equal(lookedUp,1);
 assert.equal(saved.length,1);
});

test("success requires a continuous minute, is sent once, and cannot be manufactured by a seek",()=>{
 const tracker=new SourceSuccessTracker();
 for(let t=0;t<60;t+=10) assert.equal(tracker.observe(sample(t),t*1000,true),null);
 assert.deepEqual(tracker.observe(sample(60),60000,true),{playedSeconds:60,playedFrames:1440,droppedFramesDelta:0});
 assert.equal(tracker.observe(sample(70),70000,true),null);
 for(const interrupt of ["hidden","paused","seeking","buffering","jump","stalled","drops","gap","missing-counter"]) {
  const check=new SourceSuccessTracker(); check.observe(sample(0),0,true);
  const next=sample(10);
  if(interrupt==="paused")next.paused=true;if(interrupt==="seeking")next.seeking=true;if(interrupt==="buffering")next.readyState=2;
  if(interrupt==="jump")next.position+=100;if(interrupt==="stalled")next.position=200;if(interrupt==="drops")next.droppedFrames=60;if(interrupt==="missing-counter")delete next.decodedFrames;
  assert.equal(check.observe(next,interrupt==="gap"?20000:10000,interrupt!=="hidden"),null);
  assert.equal(check.observe(sample(60),60000,true),null,interrupt);
 }
});

test("installed diagnostics batch exactly one success observation without adding a request loop",context=>{
 context.mock.timers.enable({apis:["setInterval"]});let elapsed=0;
 context.mock.method(performance,"now",()=>elapsed);
 const media=new EventTarget(), batches=[];
 Object.assign(media,{...sample(0),currentTime:200,duration:3600,currentSrc:"https://private.test/?token=secret",buffered:{length:0},getVideoPlaybackQuality:()=>({totalVideoFrames:100+elapsed/1000*24,droppedVideoFrames:0})});
 const logger=installPlaybackDiagnostics(media,"session-one",async(_url,init)=>{batches.push(JSON.parse(init.body));return new Response();});
 for(let t=10;t<=100;t+=10){elapsed=t*1000;media.currentTime=200+t;context.mock.timers.tick(10000);}
 logger.dispose();
 const events=batches.flatMap(batch=>batch.events), success=events.filter(row=>row.event==="source-success");
 assert.equal(success.length,1);assert.equal(success[0].playedSeconds,60);assert.equal(success[0].playedFrames,1440);
 assert.equal(validatePlaybackDiagnostics({events:success})[0].detail.playedSeconds,60);
 assert.doesNotMatch(JSON.stringify(events),/secret|private\.test/);
});

test("success diagnostics are sanitized and server checks reject insufficient or unhealthy observations",()=>{
 const event={event:"source-success",elapsedMs:70000,playedSeconds:60,playedFrames:1440,droppedFramesDelta:0,visibility:"visible",...sample(70),hash:hash(1),deviceKey:"forged"};
 const [{detail}]=validatePlaybackDiagnostics({events:[event]});
 assert.equal(validSourceSuccess(event.event,detail),true);assert.equal(detail.hash,undefined);assert.equal(detail.deviceKey,undefined);
 for(const changed of [{playedSeconds:59},{elapsedMs:50000},{playedFrames:100},{droppedFramesDelta:100},{visibility:"hidden"},{paused:true},{seeking:true},{ended:true},{readyState:1}]) assert.equal(validSourceSuccess(event.event,{...detail,...changed}),false);
});

test("stored evidence is bounded, isolated, expires, and cannot restore a rejected hash",async()=>{
 const supabase=await supabaseFixture(), db=undefined;
 const original=Object.fromEntries(Object.keys(supabase.env).map(key=>[key,process.env[key]]));Object.assign(process.env,supabase.env);const uninstall=supabase.install();
 try {
  for(const n of [1,2,3,4]) await saveVersionSuccess(db,scope,item,device,hash(n));
  assert.equal((await successfulVersions(db,scope,item,device)).length,3);
  assert.deepEqual(await successfulVersions(db,scope,item,"c".repeat(64)),[]);
  assert.deepEqual(await successfulVersions(db,scope,"item_movie_tvdb_2",device),[]);
  assert.deepEqual(await successfulVersions(db,"d".repeat(64),item,device),[]);
  await saveVersions(db,scope,item,[],hash(5)); await saveVersionSuccess(db,scope,item,device,hash(5));
  assert.equal((await successfulVersions(db,scope,item,device)).includes(hash(5)),false);
  await supabase.pg.query("UPDATE novi_playback_version_success SET succeeded_at='2020-01-01'");assert.deepEqual(await successfulVersions(db,scope,item,device),[]);
  supabase.failNext(()=>Response.json({message:"unavailable"},{status:400}));assert.deepEqual(await successfulVersions(db,scope,item,device),[],"an outage never blocks playback");
  const profile={profileVersion:3,directPlayProfiles:[{videoCodecs:["h264"]}]};
  assert.notEqual(await playbackDeviceKey("device1",profile),await playbackDeviceKey("device2",profile));
  assert.notEqual(await playbackDeviceKey("device1",profile),await playbackDeviceKey("device1",{...profile,profileVersion:4}));
 } finally {uninstall();await supabase.close();for(const [key,value] of Object.entries(original)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test("Supabase success evidence is service-only, repeatable, bounded and honors rejection",async()=>{
 const pg=freshPGlite();
 try {
  await pg.exec("create role anon;create role authenticated;create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202610190026_playback_versions.sql",import.meta.url),"utf8"));
  const sql=await readFile(new URL("../supabase/migrations/202610200027_playback_version_success.sql",import.meta.url),"utf8");await pg.exec(sql);await pg.exec(sql);
  const save=n=>pg.query("select public.novi_record_playback_version_success('server-one',$1,$2,$3,$4)",[scope,item,device,hash(n)]);
  for(const n of [1,2,3,4])await save(n);
  assert.equal((await pg.query("select * from public.novi_playback_version_success")).rows.length,3);
  await pg.query("select public.novi_save_playback_versions('server-one',$1,$2,'[]'::jsonb,$3)",[scope,item,hash(5)]);await save(5);
  assert.equal((await pg.query("select * from public.novi_playback_version_success where hash=$1",[hash(5)])).rows.length,0);
  await pg.exec("set role authenticated");await assert.rejects(save(1),/permission denied/);await assert.rejects(pg.query("select * from public.novi_playback_version_success"),/permission denied/);
  await pg.exec("reset role;set role service_role");await save(1);
 }finally{await pg.close();}
});
