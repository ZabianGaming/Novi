import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { DirectCopyRecovery, DirectDeliveryRecovery, PreparedDirectLink, SlowStartPatience } from "../app/watch/direct-delivery.ts";
import { playbackTimeline, seekPlayback } from "../app/watch/timeline.ts";
import { StartupRecovery } from "../app/watch/startup-recovery.ts";
import * as captions from "../app/watch/captions.ts";
import { createScrubber } from "../app/watch/scrub.ts";
import * as sheetDrag from "../app/watch/sheet-drag.ts";
import { inNextEpisodeWindow } from "../app/watch/episode-end.ts";
import { introMatchesTimeline, introSkipDecision } from "../modules/playback/intro-markers.ts";
import { webPlaybackRequest, PlaybackSessionRequestError } from "../app/watch/session-request.ts";

export function versionPlayerFixture(title = "Example", jitter = false, cloud = false, conversionStatus = 201, tv = false, manualPlayback = false, launch = {}) {
  const slots=[], effects=[], requests=[], replacements=[], intervals=[], lifecycle=new Map();
  let cursor=0, initialized=false, failReplacement=false, reportFrameDrops;
  let renew=async()=>({url:"https://media.fixture/prepared",refreshAfterSeconds:600});
  const jsx=(type,props)=>({type,props});
  const initialFixtureSession={videoCodecHint:"hevc",id:"old-session",sourceId:"source_torbox_1_0",delivery:"torbox-direct",url:"https://media.fixture/one",durationSeconds:3600,quality:"auto",qualityOptions:["auto","original"],audioStreams:[],selectedAudioStreamIndex:null,method:"direct-play"};
  const state=initial=>{const index=cursor++;if(!(index in slots))slots[index]=typeof initial==="function"?initial():initial;return [slots[index],value=>{slots[index]=typeof value==="function"?value(slots[index]):value;}];};
  const deps={
    "./episode-end":{inNextEpisodeWindow},
    "@/modules/playback/intro-markers":{introMatchesTimeline,introSkipDecision},
    "./next-episode":{NextEpisode:"next-episode"},
    "../tv/player-controls":{TvPlayerControls:"tv-player-controls"},
    "../tv/mode":{readTvMode:()=>tv,subscribeTvMode(){}},
    "../deployment-capabilities":{useDeploymentCapabilities:()=>({noviDelivery:!cloud})},
    "./diagnostics":{installPlaybackDiagnostics:(_media,_id,_send,onHeavyFrameDrops)=>{reportFrameDrops=onHeavyFrameDrops;return {record(){},hasHeavyFrameDrops:()=>jitter,dispose(){}};}},
    "./codec-experience":{avoidJitteryCodec:codec=>requests.push({kind:"learn-codec",codec})},
    react:{useSyncExternalStore:(_subscribe,snapshot)=>snapshot(),useState:state,useRef:initial=>state(()=>({current:initial}))[0],useEffect:fn=>{if(!initialized)effects.push(fn);},useMemo:fn=>fn(),useCallback:fn=>fn,useImperativeHandle:()=>{}},
    "react/jsx-runtime":{jsx,jsxs:jsx,Fragment:Symbol.for("react.fragment")},
    "./watch.module.css":{default:new Proxy({},{get:(_target,name)=>name})},"./overlay.module.css":{default:new Proxy({},{get:(_target,name)=>name})},
    "./direct-delivery":{DirectCopyRecovery,DirectDeliveryRecovery,PreparedDirectLink,SlowStartPatience,warmDirectLink:async(url)=>{requests.push({kind:"warmup",url});return launch.warmup?.(url)??{outcome:"ready",elapsedMs:0};},refreshDirectDelivery:(id,signal)=>{requests.push({kind:"renewal",id});return renew(id,signal);}},"./startup-recovery":{StartupRecovery},
    "./session-request":{webPlaybackRequest,PlaybackSessionRequestError},
    "../client-errors":{reportClientError:report=>requests.push({kind:"error-report",...report})},
    "./timeline":{playbackTimeline,seekPlayback},
    "./captions":captions,"./scrub":{createScrubber},"./sheet-drag":sheetDrag,
    "../playback-history":{syncPlaybackHistory:async()=>{},currentResumeGeneration:()=>0,playbackKey:()=>"movie:1",readPlaybackHistory:()=>[],savePlaybackProgress:()=>requests.push({kind:"progress"})},
    "../client-device":{measuredWebDeviceForPlayback:()=>({id:"device"})},
    "./click-actions":{createPlayerClickActions:()=>({cancel(){}}),createTouchTapSeek:()=>({tap(){},cancel(){}})},
    "./sdr-recovery":{findCompatibleDirectPlayback:async(...args)=>{replacements.push(args);if(failReplacement)throw new Error("No replacement currently available");if(launch.findReplacement)return launch.findReplacement(...args);return {sourceId:"source_torbox_2_0",canonicalItemId:"item_movie_tvdb_1",href:"/watch/2/0?resumePosition=567.25"};}},
    "../torbox-retry":{fetchWithTorBoxRetry:async(url,init)=>{requests.push({url,...init}); const override = launch.delivery?.(JSON.parse(init.body)); if (override) return override; if (JSON.parse(init.body).providerStreaming) return conversionStatus === 201 ? Response.json({delivery:"torbox-direct",providerStreaming:true,selectedSourceId:"source_torbox_1_0",playSessionId:"converted-session",streamUrl:"https://media.fixture/converted.m3u8",method:"video-transcode",audioStreams:[],selectedAudioStreamIndex:null,qualityOptions:["auto","original"]}) : Response.json({type:conversionStatus === 409 ? "https://novi.local/problems/torbox_output_unsupported" : "https://novi.local/problems/torbox_output_unavailable",detail:"Conversion unavailable"}, {status:conversionStatus});return Response.json({delivery:"torbox-direct",selectedSourceId:"source_torbox_2_0",playSessionId:"new-session",streamUrl:"https://media.fixture/two",method:"direct-play",audioStreams:[],selectedAudioStreamIndex:null,qualityOptions:["auto","original"]});}},
  };
  const environment={exports:{},initialFixtureSession,AbortController,URL,URLSearchParams,setTimeout,clearTimeout,queueMicrotask,requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame(){},Request:class LegacyRequest{},
    setInterval:fn=>{intervals.push(fn);return 1;},clearInterval(){},document:{documentElement:{dataset:{noviTv:String(tv)}},visibilityState:"visible",addEventListener(){},removeEventListener(){}},
    window:{addEventListener:(name,fn)=>lifecycle.set(name,fn),removeEventListener:name=>lifecycle.delete(name),location:{pathname:"/watch/1/0",search:"",origin:"http://novi.test"}},
    require:name=>deps[name]??{},
    fetch:async(url,init)=>{requests.push({url,...init});return new Response(null,{status:204});},
  };
  const source=readFileSync(new URL("../app/watch/player.tsx",import.meta.url),"utf8").replace("retrySession.current = () => {", "globalThis.fixtureOpenSession = openSession; retrySession.current = () => {").replace("useState<SessionDelivery | null>(null)","useState<SessionDelivery | null>(initialFixtureSession)").replace("sessionDeliveryRef.current = sessionDelivery;", "sessionDeliveryRef.current = sessionDelivery; globalThis.fixtureDelivery = sessionDelivery;").replace("recoverDirectCopy.current = (failedSourceId) => {", "globalThis.fixtureRefresh = refreshDirect; globalThis.fixtureRecover = recoverDirectCopy.current = (failedSourceId) => {");
  const sessionEffects={...environment,exports:{}};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/watch/session-effects.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sessionEffects);
  deps["./session-effects"]=sessionEffects.exports;
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,environment);
  const props={manualPlayback,registeredDeviceId:launch.deviceId,canonicalItemId:"item_movie_tvdb_1",sourceId:"source_torbox_1_0",torrentId:"1",fileId:"0",torboxDirectStreamingEnabled:true,context:{tvdbId:1,mediaType:"movie",name:title,year:"2020"}};
  const render=()=>{cursor=0;const tree=environment.exports.NoviPlayer(props);initialized=true;return tree;};
  const find=predicate=>{let found;const walk=node=>{if(!node||typeof node!=="object")return;if(Array.isArray(node))return node.forEach(walk);if(predicate(node))found=node;walk(node.props?.children);};walk(render());return found;};
  render();
  const video=find(node=>node.type==="video");
  video.props.ref.current={currentTime:567.25,duration:3600,paused:false,readyState:4,error:null,addEventListener(){},removeEventListener(){},pause(){this.paused=true;},removeAttribute(){},load(){this.currentTime=0;this.readyState=0;}};
  effects.find(fn=>String(fn).includes("stopTarget.current = sessionDelivery"))();
  effects.find(fn=>String(fn).includes("installPlaybackDiagnostics"))();
  return {openInitial:()=>environment.fixtureOpenSession("auto",null,true), retry:()=>environment.fixtureOpenSession("auto",null,false),setTvMode:value=>{tv=value;},startProgressWatch:()=>effects.find(fn=>String(fn).includes("const save ="))(),startHeartbeat:()=>effects.find(fn=>String(fn).includes("const heartbeat ="))(),tickHeartbeat:()=>intervals.at(-1)(),pagehide:()=>lifecycle.get("pagehide")?.(new Event("pagehide")),refresh:required=>environment.fixtureRefresh(required),delivery:()=>{render();return environment.fixtureDelivery;},renew:fn=>{renew=fn;},recover:()=>environment.fixtureRecover(),render,find,requests,replacements,media:video.props.ref.current,reportFrameDrops:()=>reportFrameDrops(),setSession:changes=>Object.assign(initialFixtureSession,changes),failReplacement:value=>{failReplacement=value;}};
}

test("opening playback reuses launch registration and repairs a missing registration once", async () => {
  const launch = { deviceId: "already-registered" };
  const f = versionPlayerFixture("Example", false, true, 201, false, false, launch);
  await f.openInitial();
  assert.equal(f.requests.some(request => request.url?.includes("/devices/register")), false);
  assert.equal(JSON.parse(f.requests.find(request => request.url?.includes("/playback-info")).body).deviceId, launch.deviceId);

  const stale = versionPlayerFixture("Example", false, true, 201, false, false, {
    ...launch, delivery: body => body.deviceId === launch.deviceId
      ? Response.json({ type: "https://novi.local/problems/device_not_registered" }, { status: 403 }) : undefined,
  });
  await stale.openInitial();
  assert.equal(stale.requests.filter(request => request.url?.includes("/devices/register")).length, 1);
  assert.deepEqual(stale.requests.filter(request => request.url?.includes("/playback-info")).map(request => JSON.parse(request.body).deviceId),
    [launch.deviceId, "device"]);
});

test('changing TV presentation keeps the same mounted video and current playback position',()=>{
  const fixture=versionPlayerFixture();const media=fixture.media;
  assert.equal(fixture.find(node=>node.type==='tv-player-controls'),undefined);
  fixture.setTvMode(true);assert.ok(fixture.find(node=>node.type==='tv-player-controls'));
  assert.equal(fixture.find(node=>node.type==='video').props.ref.current,media);assert.equal(media.currentTime,567.25);
  fixture.setTvMode(false);assert.equal(fixture.find(node=>node.type==='tv-player-controls'),undefined);
  assert.equal(fixture.find(node=>node.type==='video').props.ref.current,media);assert.equal(media.currentTime,567.25);
});

test("automatic codec learning only applies to the current direct session and never switches the file", () => {
  const fixture=versionPlayerFixture("Minions",true,true);
  fixture.reportFrameDrops();
  assert.deepEqual(fixture.requests,[{kind:"learn-codec",codec:"hevc"}]);
  assert.equal(fixture.media.paused,false);
  assert.equal(fixture.replacements.length,0);
  fixture.setSession({delivery:"novi"}); fixture.reportFrameDrops();
  assert.equal(fixture.requests.length,1);
  fixture.setSession({delivery:"torbox-direct",id:"another-session"}); fixture.reportFrameDrops();
  assert.equal(fixture.requests.length,1,"late evidence cannot teach a replacement's codec");
});

test("TV presentation uses the same video, seek path and final progress flush", () => {
  const fixture=versionPlayerFixture("TV fixture",false,true,201,true);
  const controls=fixture.find(node=>node.type==="tv-player-controls");
  assert.ok(controls);
  assert.equal(controls.props.title,"TV fixture");
  controls.props.seek(900);
  assert.equal(fixture.media.currentTime,900);
  controls.props.pause(); assert.equal(fixture.media.paused,true);
  const menus=controls.props.menus;
  assert.equal(menus.find(menu=>menu.id==="audio").options.length,0);
  assert.equal(menus.find(menu=>menu.id==="subtitles").options.find(option=>option.id==="english").disabled,true);
  assert.deepEqual(Array.from(menus.find(menu=>menu.id==="quality").options,option=>option.id),["auto","original"]);
  fixture.startProgressWatch(); fixture.pagehide();
  assert.ok(fixture.requests.some(request=>request.kind==="progress"));
  let videos=0;const walk=node=>{if(!node||typeof node!=="object")return;if(Array.isArray(node))return node.forEach(walk);if(node.type==="video")videos++;walk(node.props?.children);};walk(fixture.render());
  assert.equal(videos,1);
});

test("manual replacement learns a struggling codec before requesting the next version", async()=>{
  const fixture=versionPlayerFixture("Example",true);
  fixture.find(node=>node.type==="button"&&node.props?.["aria-label"]==="Try another version").props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fixture.requests[0].kind,"learn-codec");
  assert.equal(fixture.requests[0].codec,"hevc");
  assert.equal(fixture.replacements.length,1);
  const smooth=versionPlayerFixture();
  smooth.find(node=>node.type==="button"&&node.props?.["aria-label"]==="Try another version").props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(smooth.requests.some(row=>row.kind==="learn-codec"),false);
});

test("player switch saves the offset before detaching, stops old delivery, rejects it and prevents double clicks",async()=>{
  const fixture=versionPlayerFixture();
  const button=fixture.find(node=>node.type==="button"&&node.props?.["aria-label"]==="Try another version");
  button.props.onClick();button.props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fixture.replacements.length,1);
  const args=fixture.replacements[0];
  assert.equal(args[1],"source_torbox_1_0");assert.equal(args[5],567.25);assert.equal(args[7],true);
  assert.equal(fixture.media.currentTime,0,"old media was detached after capturing the offset");
  const stopped=fixture.requests.find(row=>row.method==="DELETE");assert.equal(stopped.url,"/api/v1/playback/sessions/old-session");
  const opened=fixture.requests.find(row=>row.url?.includes("playback-info"));
  assert.equal(JSON.parse(opened.body).startPositionSeconds,567.25);
  assert.equal(JSON.parse(opened.body).sourceId,"source_torbox_2_0");
  assert.ok(fixture.requests.find(row=>row.kind==="progress"));
});

test("retrying a failed version switch retains the captured position after the old media clock resets",async()=>{
  const fixture=versionPlayerFixture();fixture.failReplacement(true);
  fixture.find(node=>node.type==="button"&&node.props?.["aria-label"]==="Try another version").props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  fixture.failReplacement(false);
  const retry=fixture.find(node=>node.type==="button"&&node.props?.["aria-label"]==="Try another version");
  assert.equal(retry.props.disabled,false);retry.props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fixture.replacements.length,2);assert.equal(fixture.replacements[1][5],567.25);
});


test("cloud version replacement preserves offset and opens only direct delivery", async () => {
  const f = versionPlayerFixture("Cloud example", false, true);
  assert.equal(f.find(node => node.type === "button" && node.props?.children === "Try streaming through Novi"), undefined);
  f.find(node => node.type === "button" && node.props?.["aria-label"]==="Try another version").props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.replacements[0][5], 567.25);
  const opened = f.requests.filter(row => row.url?.includes("playback-info"));
  assert.equal(opened.length, 1);
  assert.equal(JSON.parse(opened[0].body).delivery, "torbox-direct");
});


test("decode recovery tries the same file through TorBox once before searching another copy", async () => {
  const f = versionPlayerFixture("Conversion", false, true);
  assert.equal(f.recover(), true); assert.equal(f.recover(), true);
  await new Promise(resolve => setImmediate(resolve));
  const opened = f.requests.filter(row => row.url?.includes("playback-info"));
  assert.equal(opened.length, 1);
  const body = JSON.parse(opened[0].body);
  assert.equal(body.providerStreaming, true); assert.equal(body.sourceId, "source_torbox_1_0");
  assert.equal(body.startPositionSeconds, 567.25); assert.equal(body.delivery, "torbox-direct");
  assert.equal(f.replacements.length, 0);
});

test("overlapping recovery signals and delivery retries reuse the same acquired replacement", async () => {
  let resolveReplacement;
  const pending = new Promise(resolve => { resolveReplacement = resolve; });
  let opens = 0;
  const f = versionPlayerFixture("Recovery", false, true, 201, false, false, {
    findReplacement: () => pending,
    delivery: () => ++opens === 1 ? Response.json({ detail: "Temporary delivery failure" }, { status: 502 }) : undefined,
  });
  f.setSession({ method: "remux" });
  assert.equal(f.recover(), true);
  assert.equal(f.recover(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.replacements.length, 1);
  resolveReplacement({ sourceId: "source_torbox_2_0", canonicalItemId: "item_movie_tvdb_1", href: "/watch/2/0" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.recover(), true, "late signals from the original file are already handled");
  await f.retry();
  assert.equal(f.replacements.length, 1);
  assert.deepEqual(f.requests.filter(request => request.url?.includes("playback-info")).map(request => JSON.parse(request.body).sourceId),
    ["source_torbox_2_0", "source_torbox_2_0"]);
});

test("a confirmed incompatible replacement can be replaced with another verified file", async () => {
  const f = versionPlayerFixture("Recovery", false, true, 201, false, false, {
    findReplacement: (_context, failedSource) => ({
      sourceId: failedSource === "source_torbox_1_0" ? "source_torbox_2_0" : "source_torbox_3_0",
      canonicalItemId: "item_movie_tvdb_1", href: "/watch/2/0",
    }),
    delivery: body => body.sourceId === "source_torbox_2_0"
      ? Response.json({ type: "https://novi.local/problems/direct_source_incompatible" }, { status: 409 })
      : undefined,
  });
  f.setSession({ method: "remux" });
  assert.equal(f.recover(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.replacements.map(args => args[1]), ["source_torbox_1_0", "source_torbox_2_0"]);
  assert.deepEqual(Array.from(f.replacements[1][6]), ["/watch/1/0", "/watch/2/0"]);
  assert.equal(JSON.parse(f.requests.filter(request => request.url?.includes("playback-info")).at(-1).body).sourceId, "source_torbox_3_0");
});

test("manual playback retries only the selected file and never searches for a replacement", async () => {
  for (const status of [201, 409, 503]) {
    const f = versionPlayerFixture("Manual", false, true, status, false, true);
    assert.equal(f.find(node => node.type === "button" && node.props?.title === "Reject this copy and resume another at your current position"), undefined);
    assert.equal(f.recover(), true);
    await new Promise(resolve => setImmediate(resolve));
    const request = f.requests.find(row => row.url?.includes("playback-info"));
    const body = JSON.parse(request.body);
    assert.equal(body.manualPlayback, true); assert.equal(body.providerStreaming, true);
    assert.equal(body.sourceId, "source_torbox_1_0");
    assert.equal(f.replacements.length, 0);
    f.recover(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.replacements.length, 0);
  }
});

test("unsupported conversion advances to another source but a provider outage does not reject the file", async () => {
  for (const status of [409, 503]) {
    const f = versionPlayerFixture("Conversion", false, true, status);
    f.recover(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.replacements.length, status === 409 ? 1 : 0);
    assert.equal(f.requests.filter(row => row.url?.includes("playback-info") && JSON.parse(row.body).providerStreaming).length, 1);
  }
});

test("already converted HLS skips another conversion attempt when decoding fails", async () => {
  const f = versionPlayerFixture("Conversion", false, true);
  f.setSession({providerStreaming:true, method:"video-transcode"});
  f.recover(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.replacements.length, 1);
  assert.equal(f.requests.some(row => row.url?.includes("playback-info") && JSON.parse(row.body).providerStreaming), false);
});


test("quality reopening retains the provider delivery route instead of retrying the failed original", async () => {
  const f=versionPlayerFixture("Conversion",false,true);
  f.setSession({providerStreaming:true,method:"video-transcode"});
  const settings=f.find(node=>node.type==="button"&&node.props?.['aria-label']==="Playback settings");
  settings.props.onClick();
  f.find(node=>node.type==="button"&&Array.isArray(node.props?.children)&&node.props.children.some(child=>child?.props?.children==="Video Quality")).props.onClick();
  const original=f.find(node=>node.type==="button"&&Array.isArray(node.props?.children)&&node.props.children[0]==="Original quality");
  original.props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(JSON.parse(f.requests.find(row=>row.url?.includes("playback-info")).body).providerStreaming,true);
  assert.equal(f.replacements.length,0);
});


test("scheduled link renewal leaves a healthy paused or playing source untouched",async()=>{
  for(const paused of [true,false]){
    const f=versionPlayerFixture();f.media.paused=paused;const current=f.delivery();
    await f.refresh(false);
    assert.equal(f.delivery(),current,"React source attachment must not rerun");
    assert.equal(f.media.currentTime,567.25);assert.equal(f.media.paused,paused);
    assert.equal(f.requests.filter(row=>row.kind==="renewal").length,1);
    await f.refresh(true);
    assert.equal(f.delivery().url,"https://media.fixture/prepared");
    assert.equal(f.delivery().id,"old-session");
    f.media.currentTime=0;f.find(node=>node.type==="video").props.onLoadedMetadata();
    assert.equal(f.media.currentTime,567.25);assert.equal(f.media.paused,paused);
    assert.equal(f.requests.filter(row=>row.kind==="renewal").length,1,"use the standby URL without another API call");
    assert.equal(f.replacements.length,0);
  }
});

test("a connection failure during background renewal coalesces and activates only the resulting link",async()=>{
  const f=versionPlayerFixture();let finish;
  f.renew(()=>new Promise(resolve=>{finish=resolve;}));
  const background=f.refresh(false);await f.refresh(true);
  assert.equal(f.requests.filter(row=>row.kind==="renewal").length,1);
  finish({url:"https://media.fixture/recovered",refreshAfterSeconds:600});await background;
  assert.equal(f.delivery().url,"https://media.fixture/recovered");
  assert.equal(f.media.currentTime,567.25);assert.equal(f.replacements.length,0);
});

test("failed background preparation cannot interrupt healthy playback or switch sources",async()=>{
  const f=versionPlayerFixture();const current=f.delivery();
  f.renew(async()=>{throw Error("Provider temporarily unavailable");});
  await f.refresh(false);
  assert.equal(f.delivery(),current);assert.equal(f.media.paused,false);assert.equal(f.replacements.length,0);
});

test("late renewal responses cannot replace a manually selected version",async()=>{
  const f=versionPlayerFixture();let finish;
  f.renew(()=>new Promise(resolve=>{finish=resolve;}));
  const background=f.refresh(false);
  f.find(node=>node.type==="button"&&node.props?.["aria-label"]==="Try another version").props.onClick();
  await new Promise(resolve=>setImmediate(resolve));f.render();
  finish({url:"https://media.fixture/stale",refreshAfterSeconds:600});await background;
  assert.equal(f.delivery().id,"new-session");assert.notEqual(f.delivery().url,"https://media.fixture/stale");
});


test("TV progress heartbeats do not depend on keepalive during playback or on unsupported page-exit APIs",()=>{
  const f=versionPlayerFixture();const cleanup=f.startHeartbeat();
  f.tickHeartbeat();f.pagehide();cleanup();
  const heartbeats=f.requests.filter(row=>row.method==="PUT");
  assert.equal(heartbeats.length,2);assert.ok(heartbeats.every(row=>!("keepalive" in row)));
  assert.equal(JSON.parse(heartbeats[0].body).positionSeconds,567.25);
});

test("screen lock hides the overlay and Unlock screen brings the controls straight back", () => {
  const f = versionPlayerFixture();
  const chromeVisible = () => /chromeVisible/.test(f.find(node => node.type === "div" && typeof node.props?.className === "string" && node.props.className.startsWith("chrome chrome"))?.props.className || "");
  f.find(node => node.type === "button" && node.props?.["aria-label"] === "Playback settings").props.onClick();
  f.find(node => node.type === "button" && node.props?.role === "switch").props.onClick();
  assert.equal(chromeVisible(), false);
  const unlock = f.find(node => node.type === "button" && node.props?.["aria-label"] === "Unlock screen");
  assert.ok(unlock, "the unlock pill renders while locked");
  unlock.props.onClick();
  assert.equal(f.find(node => node.type === "button" && node.props?.["aria-label"] === "Unlock screen"), undefined);
  assert.equal(chromeVisible(), true, "controls return in the same tap");
});

test("a TorBox file that never starts sending ends in a retryable timeout, not an unsupported-file error", async () => {
  const f = versionPlayerFixture("Example", false, true, 201, false, false, { warmup: () => ({ outcome: "timeout", elapsedMs: 180_000 }) });
  await f.openInitial();
  const warmup = f.requests.find(request => request.kind === "warmup");
  assert.ok(warmup, "the direct link is warmed before the player attaches it");
  assert.equal(f.delivery().id, "old-session", "the cold link is never attached");
  assert.ok(f.requests.some(request => request.method === "DELETE" && request.url?.endsWith("/playback/sessions/new-session")), "the unused session is released");
  assert.deepEqual(f.requests.filter(request => request.kind === "error-report").map(report => report.code), ["web.playback_direct_timeout"]);
  const notice = f.find(node => node.props?.role === "alert");
  assert.match(JSON.stringify(notice.props.children), /hasn't started sending this file yet/);
  const retry = f.find(node => node.type === "button" && node.props?.children === "Try again");
  assert.ok(retry, "a Try again button is offered");
});

test("a TorBox file that answers the warm-up is attached as before", async () => {
  const f = versionPlayerFixture("Example", false, true, 201, false, false, {});
  await f.openInitial();
  assert.ok(f.requests.some(request => request.kind === "warmup"));
  assert.equal(f.delivery().id, "new-session");
  assert.equal(f.find(node => node.type === "button" && node.props?.children === "Try again"), undefined);
});
