import assert from "node:assert/strict";
import test from "node:test";
import { previousPlaybackSource } from "../app/resume-source.ts";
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





