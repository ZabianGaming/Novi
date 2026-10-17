import assert from "node:assert/strict";
import test from "node:test";
import { isDirectCompatible, verifyWatchDynamicRange, probeWatchRange } from "../modules/acquisition/hdr-verification.ts";
import { conservativeWebProfile } from "../modules/devices/profiles.ts";
const input = {directOnly:true,deviceId:"phone",deviceProfile:conservativeWebProfile("device_phone"),devicePlatform:"iOS",title:"Example",hdrCapabilities:{},streamingProfile:{hdrPreference:"sdr"}};
const facts = {format:"mov,mp4,m4a,3gp,3g2,mj2",duration:3600,size:1000,bitRate:4e6,streams:[{index:0,codecType:"video",codecName:"h264",width:1280,height:720,bitDepth:8,profile:null,channels:null,default:true},{index:1,codecType:"audio",codecName:"aac",channels:2,width:null,height:null,profile:null,default:true}]};
const probe = {format:"sdr",sourceProbe:facts,video:facts.streams[0],bitRate:facts.bitRate};
test("direct acquisition verifies real container, audio, video and device limits",async()=>{
 assert.equal(await isDirectCompatible(probe,input),true);
 for(const sourceProbe of [{...facts,format:"matroska"},{...facts,streams:[facts.streams[0],{...facts.streams[1],codecName:"dts"}]},{...facts,streams:[{...facts.streams[0],codecName:"av1"},facts.streams[1]]},{...facts,bitRate:100e6},{...facts,streams:[]}]) assert.equal(await isDirectCompatible({...probe,sourceProbe},input),false);
 assert.equal(await isDirectCompatible({format:"sdr"},input),false);
 assert.equal(await isDirectCompatible(probe,{...input,deviceProfile:undefined}),false);
});
test("incompatible ready sources are excluded without falling back to local or proxy",async()=>{
 const ready={state:"ready",streamHref:"/watch/25/2",detail:"Ready"};
 assert.equal((await verifyWatchDynamicRange(ready,input,async()=>probe)).state,"ready");
 const rejected=await verifyWatchDynamicRange(ready,input,async()=>({...probe,sourceProbe:{...facts,streams:[facts.streams[0],{...facts.streams[1],codecName:"dts"}]}}));
 assert.equal(rejected.state,"incompatible");assert.equal(rejected.rejectedSource,"/watch/25/2");assert.equal(rejected.streamHref,undefined);
 const local=await verifyWatchDynamicRange({...ready,streamHref:"/watch/local/asset"},input,async()=>assert.fail("local must not be probed"));assert.equal(local.state,"incompatible");
 assert.equal((await verifyWatchDynamicRange(ready,{...input,directOnly:false},async()=>({...probe,sourceProbe:undefined}))).state,"ready");
});
test("the temporary HDR probe supplies direct compatibility facts and releases its handle",async()=>{
 let released=0;const worker={openSource:async()=>({handleId:"probe"}),probeSource:async()=>facts,releaseSource:async()=>{released++;}};
 const result=await probeWatchRange("torbox","984321:1",worker,{getStreamSource:async()=>({url:new URL("https://cdn.example/media"),size:1000,fileName:"movie.mp4"})});
 assert.equal(result.sourceProbe,facts);assert.equal(released,1);assert.equal(await isDirectCompatible(result,input),true);
});

test("direct-only service requests never inspect local storage, including fallback calls",async()=>{
 const {readFileSync}=await import("node:fs");const vm=await import("node:vm");const ts=(await import("typescript")).default;
 const context={exports:{},require:()=>new Proxy({}, {get:()=>()=>assert.fail("direct-only local lookup must not call dependencies")})};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/acquisition/service.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 for(const preferCompatible of [true,false]) assert.equal((await context.exports.inspectLocalWatch({directOnly:true,preferCompatible})).state,"missing");
});
