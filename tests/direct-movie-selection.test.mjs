import * as searchAvailability from "../modules/acquisition/search-availability.ts";
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as identity from "../modules/acquisition/release-identity.ts";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
import { directFormatAllowed } from "../modules/acquisition/direct-format.ts";
import * as episodeScope from "../modules/acquisition/episode-scope.ts";
import * as anime from "../modules/acquisition/anime.ts";

const exports = {};
const dependencies = {
  "./search-availability.ts": searchAvailability, "./direct-format": { directFormatAllowed },
  "./episode-scope.ts": episodeScope,
  "./anime.ts": anime,
  "./release-identity": identity,
  "./release-match": { hasPlausibleMediaIntent: () => true },
  "./release-language": { acceptsPlaybackLanguage: () => true },
  "../profiles/streaming-profile": { normalizeStreamingProfile: () => ({}), streamingFit: () => 0 },
  "./playback-profile": { demotedForLanguage: () => false, isBrowserCompatibleName: () => true },
  "../downloads/compatibility.ts": { downloadCompatibilityHint },
  "../profiles/dynamic-range.ts": { dynamicRangeFileHint: () => "sdr" },
};
const source = readFileSync(new URL("../modules/acquisition/service.ts", import.meta.url), "utf8") + "\nexport { selectMediaFile, inspectDownloads, directFormatAllowed, findDownload, excludedFileSizes };";
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  { exports, require: name => dependencies[name] ?? {} });
const input = { tvdbId:584, title:"The Incredible Hulk", year:"2008", mediaType:"movie", scope:"movie", query:"Hulk", directOnly:true, deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264","hevc"]}]} };
const file = (id,name,size=100) => ({id,name,size,streamable:true,mediaType:"video/mp4"});
const collection = {id:121000839,name:"Marvel MCU DC collection",ready:true,cached:true,files:[file(29,"Man.of.Steel.2013.mp4",900),file(24,"Justice.League.2017.mp4",800),file(10,"2. The Incredible Hulk (2008) 720p x264.mp4",100)]};
const select = (download, options=input) => exports.selectMediaFile(download,null,null,null,options);
const inspect = (download, options=input, jobId=null) => exports.inspectDownloads([download],{...options,season:null,episode:null,mediaType:"movie",absoluteEpisode:null,isAnime:false},jobId);

test("conservative ranking promotes broad formats only when requested, without changing title matching", () => {
  const high = { id: 1, name: "The Incredible Hulk 2008 2160p HEVC", ready: true, files: [file(0, "The.Incredible.Hulk.2008.HEVC.mp4")] };
  const broad = { id: 2, name: "The Incredible Hulk 2008 1080p H264 AAC", ready: true, files: [file(0, "The.Incredible.Hulk.2008.H264.AAC.mp4")] };
  const find = preferConservativeFormats => exports.findDownload([high, broad], { title: input.title, year: input.year, mediaType: "movie" }, { ...input, preferConservativeFormats });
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

test("Pokemon multi-season packs select only S05E12, retaining device and exclusion checks",()=>{
  const options={...input,title:"Pokémon",year:"1997",mediaType:"series",isAnime:true};
  const pack={...collection,name:"Pokemon.S01-S19.DUBBED.WEBRip.AAC.2.0.x264-SRS",files:[file(1,"Pokemon.S04E12.mp4",900),file(2,"Pokemon.5x12.x264.mp4",100),file(3,"Pokemon.S05E13.mp4",800)]};
  assert.equal(exports.selectMediaFile(pack,5,12,226,options).id,2);
  assert.equal(exports.inspectDownloads([pack],{...options,season:5,episode:12,year:"1997",mediaType:"series",absoluteEpisode:226,isAnime:true},String(pack.id)).streamHref,`/watch/${pack.id}/2`);
  assert.equal(exports.selectMediaFile({...pack,files:[pack.files[0],pack.files[2]]},5,12,226,options),undefined);
  assert.equal(exports.selectMediaFile(pack,5,12,226,{...options,excludedSources:[`/watch/${pack.id}/2`]}),undefined);
  assert.equal(exports.selectMediaFile({...pack,files:[file(2,"Pokemon.S05E12.HEVC.mp4")]},5,12,226,{...options,deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]}}),undefined);
});

test("an exact torrent label never overrides a conflicting file or certifies multiple unnumbered files",()=>{
  const options={...input,title:"Show",year:null,mediaType:"series"};
  const exact={...collection,name:"Show.S05E12.x264",files:[file(1,"Show.S05E13.mp4")]};
  assert.equal(exports.selectMediaFile(exact,5,12,null,options),undefined);
  assert.equal(exports.selectMediaFile({...exact,files:[file(1,"video.mp4")]},5,12,null,options).id,1);
  assert.equal(exports.selectMediaFile({...exact,files:[file(1,"video.mp4"),file(2,"main.mp4")]},5,12,null,options),undefined);
  assert.equal(exports.selectMediaFile({...exact,files:[file(1,"Episode 13.mp4")]},5,12,null,options),undefined);
  assert.equal(exports.selectMediaFile({...exact,files:[file(1,"Show.0513.mp4")]},5,12,null,options),undefined);
  const mixed={...exact,files:[file(1,"Show.S05E12.mp4"),file(2,"video.mp4")]};
  assert.equal(exports.selectMediaFile(mixed,5,12,null,{...options,excludedSources:[`/watch/${mixed.id}/1`]}),undefined);
});


test("explicit movie polling uses the chosen file's year rather than collection year",()=>{
  const pack={...collection,name:"Movie Collection (2008 - 2019)",files:[file(10,"2. The Incredible Hulk (2008) 720p x264.mp4"),file(29,"1. Man of Steel (2013) 720p x264.mp4")]};
  const manOfSteel={...input,title:"Man of Steel",year:"2013"};
  assert.equal(inspect(pack,manOfSteel,String(pack.id)).streamHref,"/watch/121000839/29");
});

test("AirLock outranks ordinary and successful copies but never bypasses compatibility or rejection",()=>{
 const saved={id:1,hash:"a".repeat(40),airlocked:true,name:"The Incredible Hulk 2008 1080p HEVC",ready:true,files:[file(0,"The.Incredible.Hulk.2008.HEVC.mp4")]};
 const broad={id:2,hash:"b".repeat(40),name:"The Incredible Hulk 2008 1080p H264 AAC",ready:true,files:[file(0,"The.Incredible.Hulk.2008.H264.AAC.mp4")]};
 const find=options=>exports.findDownload([broad,saved],{title:input.title,year:input.year,mediaType:"movie"},{...input,preferConservativeFormats:true,successfulVersionHashes:[broad.hash],...options});
 assert.equal(find({}).id,1);
 assert.equal(find({rejectedVersionHashes:[saved.hash]}).id,2);
 assert.equal(find({excludedSources:["/watch/1/0"]}).id,2);
 assert.equal(find({deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]}}).id,2);
 assert.equal(exports.findDownload([{...saved,name:"Man of Steel 2013",files:[file(0,"Man.of.Steel.2013.mp4")]},broad],{title:input.title,year:input.year,mediaType:"movie"},input).id,2);
});

test("the reported Pokemon seasons 1-5 source selects A Parent Trapped with Pro delivery", () => {
  const options = { ...input, title: "Pokemon", year: "1997", mediaType: "series", isAnime: true, episodeName: "A Parent Trapped!", providerStreaming: true };
  const pack = { ...collection, name: "Pokemon Seasons 1-5 + Banned Eps (High Quality) MKV DVDRip (Re-U", files: [file(184, "Pokemon - 221 - A Parent Trapped! [DarkDream].mkv"), file(154, "Pokemon - 226 - Espeon, Not Included [DarkDream].mkv", 900)] };
  assert.equal(exports.selectMediaFile(pack, 5, 12, 226, options)?.id, 184);
  assert.equal(exports.inspectDownloads([pack], { ...options, season: 5, episode: 12, year: "1997", mediaType: "series", absoluteEpisode: 226, isAnime: true }).streamHref, `/watch/${pack.id}/184`);
  assert.equal(exports.selectMediaFile(pack, 5, 12, 226, { ...options, providerStreaming: false }), undefined);
  assert.equal(exports.selectMediaFile(pack, 5, 12, 226, { ...options, excludedSources: [`/watch/${pack.id}/184`] }), undefined);
  const mp4 = { ...pack, name: "pokemon season 5 Master Quest 212-276 Episods", files: [file(12,"Pokemon_Master_Quest_-_223_-_A_Parent_Trapped.mp4"),file(13,"Pokemon_Master_Quest_-_226_-_Nerves_of_Steelix.mp4",900)] };
  assert.equal(exports.selectMediaFile(mp4, 5, 12, 226, options)?.id, 12);
  assert.equal(exports.directFormatAllowed("Pokemon.S05E12.HEVC.mkv", { ...options, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } }), false, "provider container conversion does not certify unsupported codecs");
});

test("a new version never repeats the excluded file repackaged inside another torrent",()=>{
  const failed={id:176123985,name:"The Incredible Hulk 2008 1080p",ready:true,files:[file(0,"The.Incredible.Hulk.2008.1080p.mp4",2_169_174_009)]};
  const pack={id:176143466,name:"The Incredible Hulk 2008 trilogy pack",ready:true,files:[file(1,"Extras.mp4",400_000_000),file(2,"The.Incredible.Hulk.2008.1080p.mp4",2_169_174_009)]};
  const other={id:5,name:"The Incredible Hulk 2008 1080p BluRay",ready:true,files:[file(0,"The.Incredible.Hulk.2008.1080p.BluRay.mp4",3_000_000_000)]};
  const sizes=[...exports.excludedFileSizes([failed,pack,other],["/watch/176123985/0"])];
  assert.deepEqual(sizes,[2_169_174_009]);
  const options={...input,excludedSources:["/watch/176123985/0"],excludedFileSizes:sizes};
  assert.equal(select(pack,{...options,excludedFileSizes:undefined}).id,2,"without the size check the pack copy would be chosen");
  assert.equal(select(pack,options),undefined,"the same bytes in another torrent are excluded too");
  assert.equal(select(other,options).id,0,"a genuinely different copy still qualifies");
});
test("identical-file exclusion ignores unknown, malformed and tiny excluded files",()=>{
  const small={id:9,name:"Clip",ready:true,files:[file(0,"clip.mp4",1_000_000),file(1,"sizeless.mp4",null)]};
  assert.equal(exports.excludedFileSizes([small],["/watch/9/0","/watch/9/1","/watch/404/0","/elsewhere"]).length,0);
  assert.equal(exports.excludedFileSizes([small],undefined).length,0);
});
