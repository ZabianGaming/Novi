import assert from "node:assert/strict";
import test from "node:test";
import { previousPlaybackSource } from "../app/resume-source.ts";
import { checkResumeCompatibility, resumeNeedsAppleRemux } from "../modules/playback/resume-compatibility.ts";
import { conservativeWebProfile } from "../modules/devices/profiles.ts";
import { parsePlaybackTarget } from "../app/watch/playback-target.ts";

const target = { tvdbId:10, mediaType:"movie" };
const href = "/watch/25/2?tvdbId=10&mediaType=movie&name=Example&resumeSource=1&resumePosition=85.5";

test("resume keeps the saved file and server position without choosing another release", async () => {
  let calls=0;
  const result=await previousPlaybackSource(target,"phone",()=>{},undefined,{fetcher:async(path,init)=>{
    calls++;assert.equal(path,"/api/v1/playback/resume");assert.equal(JSON.parse(init.body).deviceId,"phone");return Response.json({state:"ready",streamHref:href});
  }});
  assert.equal(result,href);assert.equal(calls,1);
  assert.equal(parsePlaybackTarget(result).resumePositionSeconds,85.5);
});

test("unfinished saved files stay pinned; only confirmed missing files allow acquisition", async () => {
  let calls=0;const waits=[];
  assert.equal(await previousPlaybackSource(target,"phone",()=>{},undefined,{fetcher:async()=>Response.json(++calls===1?{state:"preparing"}:{state:"ready",streamHref:href}),wait:async ms=>{waits.push(ms);}}),href);
  assert.deepEqual(waits,[3000]);
  assert.equal(await previousPlaybackSource(target,"phone",()=>{},undefined,{fetcher:async()=>Response.json({state:"missing"})}),null);
  await assert.rejects(previousPlaybackSource(target,"phone",()=>{},undefined,{fetcher:async()=>Response.json({detail:"Provider unavailable"},{status:503})}),/Provider unavailable/);
});

test("resume rejects another episode, external links and cancellation", async () => {
  for(const streamHref of ["https://evil.test/video",href.replace("tvdbId=10","tvdbId=11"),"/watch/25/2?tvdbId=10&mediaType=series&name=Example&season=1&episode=3&resumeSource=1"]){
    await assert.rejects(previousPlaybackSource(target,"phone",()=>{},undefined,{fetcher:async()=>Response.json({state:"ready",streamHref})}));
  }
  const controller=new AbortController();controller.abort();
  await assert.rejects(previousPlaybackSource(target,"phone",()=>{},controller.signal,{fetcher:async()=>assert.fail("cancelled resume must not fetch")}),{name:"AbortError"});
});

const source = {id:"source_torbox_25_2",itemId:"item_movie_tvdb_10",provider:"torbox",protocol:"https",displayName:"Movie.mp4",container:"mp4",durationSeconds:3600,size:1000,overallBitRate:4e6,seekable:true,requiresOpening:true,supportsRange:true,available:true,fingerprint:"25:2",probeVersion:2,streams:[{id:"video",sourceId:"source_torbox_25_2",index:0,type:"video",codec:"h264",width:1280,height:720,bitDepth:8,isDefault:true},{id:"audio",sourceId:"source_torbox_25_2",index:1,type:"audio",codec:"aac",channels:2,sampleRate:48000,isDefault:true}]};

test("resume checks actual codecs, audio, resolution and bitrate against the new device", async () => {
  const device=conservativeWebProfile("device_phone");
  assert.equal((await checkResumeCompatibility(source,device,{},20e6)).direct,true);
  for(const altered of [
    {...source,streams:[{...source.streams[0],codec:"av1"},source.streams[1]]},
    {...source,streams:[source.streams[0],{...source.streams[1],codec:"dts"}]},
    {...source,streams:[{...source.streams[0],width:7680,height:4320},source.streams[1]]},
    {...source,overallBitRate:100e6},
    {...source,streams:[]},
  ]) assert.equal((await checkResumeCompatibility(altered,device,{},20e6)).direct,false);
});

test("Apple HEVC packaging requests same-file remux rather than a new release", async () => {
  const streams=[{codecType:"video",codecName:"hevc",codecTag:"hev1"}];
  assert.equal(resumeNeedsAppleRemux("iOS",streams),true);
  assert.equal(resumeNeedsAppleRemux("Windows",streams),false);
  assert.equal(resumeNeedsAppleRemux("iOS",[{codecType:"video",codecName:"hevc"}]),false,"unknown packaging should permit a direct attempt");
  assert.equal(resumeNeedsAppleRemux("iOS",[{...streams[0],codecTag:"hvc1"}]),false);
  assert.equal((await checkResumeCompatibility(source,conservativeWebProfile("device_phone"),{},20e6,true)).direct,false);
});


test("direct checks do not confuse Novi's stereo encoder output with AAC decode capability",async()=>{
  const surround={...source,streams:[source.streams[0],{...source.streams[1],channels:6}]};
  const device=conservativeWebProfile("device_phone");
  assert.equal((await checkResumeCompatibility(surround,device,{},20e6)).direct,true);
  const {planPlayback}=await import("../modules/playback/planner.ts");
  const noviPlan=await planPlayback(surround,device,{subtitleStreamIndex:"off"},{maxBitRate:20e6});
  assert.equal(noviPlan.method,"audio-transcode","explicit Novi delivery keeps its stereo output policy");
  assert.ok(noviPlan.reasons.some(reason=>reason.code==="selected-audio-stream-unsupported"));
});
