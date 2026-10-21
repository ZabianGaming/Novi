import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as identity from "../modules/acquisition/release-identity.ts";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
import { directFormatAllowed } from "../modules/acquisition/direct-format.ts";

const exports = {};
const dependencies = {
  "./direct-format": { directFormatAllowed },
  "./release-identity": identity,
  "./release-match": { hasPlausibleMediaIntent: () => true },
  "./release-language": { acceptsPlaybackLanguage: () => true },
  "../profiles/streaming-profile": { normalizeStreamingProfile: () => ({}), streamingFit: () => 0 },
  "./playback-profile": { isBrowserCompatibleName: () => true },
  "../downloads/compatibility.ts": { downloadCompatibilityHint },
  "../profiles/dynamic-range.ts": { dynamicRangeFileHint: () => "sdr" },
};
const source = readFileSync(new URL("../modules/acquisition/service.ts", import.meta.url), "utf8") + "\nexport { selectMediaFile, inspectDownloads, directFormatAllowed, findDownload };";
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  { exports, require: name => dependencies[name] ?? {} });
const input = { tvdbId:584, title:"The Incredible Hulk", year:"2008", mediaType:"movie", scope:"movie", query:"Hulk", directOnly:true, deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264","hevc"]}]} };
const file = (id,name,size=100) => ({id,name,size,streamable:true,mediaType:"video/mp4"});
const collection = {id:121000839,name:"Marvel MCU DC collection",ready:true,cached:true,files:[file(29,"Man.of.Steel.2013.mp4",900),file(24,"Justice.League.2017.mp4",800),file(10,"2. The Incredible Hulk (2008) 720p x264.mp4",100)]};
const select = (download, options=input) => exports.selectMediaFile(download,null,null,null,options);
const inspect = (download, options=input, jobId=null) => exports.inspectDownloads([download],options.title,jobId,null,null,options.year,"movie",null,false,options);

test("conservative ranking promotes broad formats only when requested, without changing title matching", () => {
  const high = { id: 1, name: "The Incredible Hulk 2008 2160p HEVC", ready: true, files: [file(0, "The.Incredible.Hulk.2008.HEVC.mp4")] };
  const broad = { id: 2, name: "The Incredible Hulk 2008 1080p H264 AAC", ready: true, files: [file(0, "The.Incredible.Hulk.2008.H264.AAC.mp4")] };
  const find = preferConservativeFormats => exports.findDownload([high, broad], input.title, null, null, input.year, null, 0, false, "movie", { ...input, preferConservativeFormats });
  assert.equal(find(true).id, 2);
  assert.equal(find(false).id, 1);
});

test("movie collection selection preserves individual title before size ranking",()=>{
  assert.equal(select(collection).id,10);
  assert.equal(inspect(collection).streamHref,"/watch/121000839/10");
  assert.equal(inspect(collection,input,String(collection.id)).streamHref,"/watch/121000839/10");
});
test("excluding the requested movie never selects another movie from its pack",()=>{
  const options={...input,excludedSources:["/watch/121000839/10"]};
  assert.equal(select(collection,options),undefined);
  assert.equal(inspect(collection,options).state,"missing");
  assert.notEqual(inspect(collection,options,String(collection.id)).state,"ready");
});
test("single generic movie filename inherits matching torrent identity only",()=>{
  const standalone={...collection,name:"The.Incredible.Hulk.2008.1080p",files:[file(1,"movie.mp4")]};
  assert.equal(select(standalone).id,1);
  assert.equal(select({...standalone,files:[file(1,"Man.of.Steel.2013.mp4")]}),undefined);
  assert.equal(select({...standalone,files:[file(1,"movie.mp4"),file(2,"video.mp4")]}),undefined);
  assert.equal(select({...standalone,name:"The.Incredible.Hulk.2003"}),undefined);
  assert.equal(select({...standalone,files:[file(1,"The.Incredible.Hulk.2003.mp4")]}),undefined);
});
test("unsupported containers reject a whole ready pack before compatibility retries",()=>{
  const mkv={...collection,files:collection.files.map(f=>({...f,name:f.name.replace(".mp4",".mkv")}))};
  assert.equal(select(mkv),undefined);
  assert.equal(inspect(mkv).state,"missing");
  assert.notEqual(inspect(mkv,input,String(mkv.id)).state,"ready");
  assert.equal(select(mkv,{...input,directOnly:false}).id,10);
  assert.equal(exports.directFormatAllowed("The Incredible Hulk 1080p",input),true);
  assert.equal(exports.directFormatAllowed("The Incredible Hulk.mkv",input),false);
  assert.equal(exports.directFormatAllowed("The Incredible Hulk.m4v",input),true,"M4V uses the MP4 container family");
});
test("series packs retain episode selection",()=>{
  const series={...collection,files:[file(1,"Show.S01E01.mp4",900),file(2,"Show.S01E02.mp4",100)]};
  assert.equal(exports.selectMediaFile(series,1,2,null,{...input,mediaType:"series",title:"Show"}).id,2);
});


test("explicit movie polling uses the chosen file's year rather than collection year",()=>{
  const pack={...collection,name:"Movie Collection (2008 - 2019)",files:[file(10,"2. The Incredible Hulk (2008) 720p x264.mp4"),file(29,"1. Man of Steel (2013) 720p x264.mp4")]};
  const manOfSteel={...input,title:"Man of Steel",year:"2013"};
  assert.equal(inspect(pack,manOfSteel,String(pack.id)).streamHref,"/watch/121000839/29");
});

test("AirLock outranks ordinary and successful copies but never bypasses compatibility or rejection",()=>{
 const saved={id:1,hash:"a".repeat(40),airlocked:true,name:"The Incredible Hulk 2008 1080p HEVC",ready:true,files:[file(0,"The.Incredible.Hulk.2008.HEVC.mp4")]};
 const broad={id:2,hash:"b".repeat(40),name:"The Incredible Hulk 2008 1080p H264 AAC",ready:true,files:[file(0,"The.Incredible.Hulk.2008.H264.AAC.mp4")]};
 const find=options=>exports.findDownload([broad,saved],input.title,null,null,input.year,null,0,false,"movie",{...input,preferConservativeFormats:true,successfulVersionHashes:[broad.hash],...options});
 assert.equal(find({}).id,1);
 assert.equal(find({rejectedVersionHashes:[saved.hash]}).id,2);
 assert.equal(find({excludedSources:["/watch/1/0"]}).id,2);
 assert.equal(find({deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]}}).id,2);
 assert.equal(exports.findDownload([{...saved,name:"Man of Steel 2013",files:[file(0,"Man.of.Steel.2013.mp4")]},broad],input.title,null,null,input.year,null,0,false,"movie",input).id,2);
});
