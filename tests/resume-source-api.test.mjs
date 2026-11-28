import * as savedMediaTypes from "../modules/acquisition/saved-media-types.ts";
import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { directFormatAllowed } from '../modules/acquisition/direct-format.ts';
import { acceptsPlaybackLanguage } from '../modules/acquisition/release-language.ts';
import { createWatchTrace } from '../modules/acquisition/watch-trace.ts';
import * as httpProblem from "../modules/http/problem.ts";

function compile(path, dependencies = {}, environment = {}) {
  const context = {exports:{}, Response, URL, URLSearchParams, process: { env: environment }, require:name => { if (name === "@/modules/acquisition/saved-media-types") return savedMediaTypes; if (name === "@/modules/acquisition/saved-media-store") return dependencies[name] ?? {}; if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities;
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  }};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  return context.exports;
}
const target = compile('../app/watch/playback-target.ts');
const href = compile('../modules/playback/href.ts');
const policy = compile('../modules/playback/progress-policy.ts');
class ProviderError extends Error { constructor(status, retryAfter) {super('Provider unavailable'); this.status=status;this.code='provider_unavailable';this.retryAfter=retryAfter;} }
function fixture(overrides={}) {
  const calls=[], traces=[];
  const saved={key:'movie:10',tvdbId:10,mediaType:'movie',name:'Example',playbackHref:'/watch/25/2?tvdbId=10&mediaType=movie&name=Example&resume=0&delivery=hls&token=secret',positionSeconds:85,durationSeconds:3600,completed:false};
  const state={user:{id:'viewer'},device:{id:"phone",profile:{directPlayProfiles:[]}},history:[saved],download:{id:25,ready:true,files:[{id:2,streamable:true}]},asset:{state:'stored'},exists:true,sourceItem:"item_movie_tvdb_10",...overrides};
  const route=compile('../app/api/v1/playback/resume/route.ts',{
    '@/modules/acquisition/saved-media-store':{listSavedMedia:async()=>state.manualLibrary},
    '@/modules/acquisition/watch-trace':{createWatchTrace:(input,options)=>createWatchTrace(input,{...options,write:async record=>{traces.push(record);}})},
    '@/modules/acquisition/service':{preferredAirlockWatch:async()=>{state.airlockChecks=(state.airlockChecks??0)+1;return state.airlock??null;}},
    '@/modules/profiles/account-streaming-profile':{readAccountStreamingProfile:async()=>({releaseLanguage:state.releaseLanguage ?? 'any'})},
    '@/modules/acquisition/release-language':{acceptsPlaybackLanguage},
    '@/modules/media-sources/transient-registration':{registerTorboxPlaybackSource:async(db,value)=>{calls.push(['register',value.torrentId,value.fileId]);}},
    '@/modules/playback/cloud-session-store':{PlaybackStorageError:class extends Error{},cloudPlaybackEnabled:()=>true},
    '@/modules/accounts/supabase-server':{getNoviUser:async()=>state.user},
    '@/modules/devices/registration':{getDevice:async(db,user,device)=>{calls.push(['device',user,device]);return state.device;}},
    '@/modules/runtime':{getRuntimeBindings:()=>state.noDatabase?{}:({DB:{prepare:()=>({bind:()=>({first:async()=>({itemId:state.sourceItem})})})}})},
    '@/modules/media-sources/cloud-store':{sourceByProviderKey:async()=>{if(state.sourceError)throw state.sourceError;return {item_id:state.sourceItem};}},
    '@/modules/acquisition/version-store':{VersionStorageError:class extends Error{},versionAccountScope:async()=>"fixture",readVersions:async()=>state.versions??[]},
    '@/modules/acquisition/direct-format':{directFormatAllowed},
    '@/modules/torbox/playback-settings':{loadTorBoxPlaybackSettings:async()=>{state.settingsReads=(state.settingsReads??0)+1;return {directStreamingEnabled:state.directStreaming!==false};}},
    '@/modules/playback/progress-store':{readPlaybackProgress:async (user,key)=>{calls.push(['history',user,key]);return state.history.find(item=>item.key===key);}},
    '@/modules/playback/progress-policy':policy,
    '@/modules/playback/href':href,
    '@/app/watch/playback-target':target,
    '@/modules/torbox/client':{TorBoxClientError:ProviderError,TorBoxClient:class {
      async getDownload(id){calls.push(['download',id]);if(state.verificationDelay)await new Promise(resolve=>setTimeout(resolve,state.verificationDelay));if(state.error)throw state.error;return state.download;}
      async supportsWebStreaming(){state.streamingChecks=(state.streamingChecks??0)+1;return Boolean(state.providerStreaming);}
    }},
    '@/modules/library/client':{LocalLibraryError:ProviderError,LocalLibraryClient:class {async importStatus(){if(state.error)throw state.error;return state.asset;}async verifyAssets(ids){return {results:[{id:ids[0],exists:state.exists}]};}}},
  }, { NOVI_POLICY_STORE: state.manualLibrary ? "supabase" : undefined });
  return {state,calls,traces,request:async(input={})=>route.POST(new Request('https://novi.test/api/v1/playback/resume',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tvdbId:10,mediaType:'movie',deviceId:'phone',...input})}))};
}

test('resume pins the saved exact file and authoritative position, stripping stale flags and tokens',async()=>{
 const f=fixture();const response=await f.request({href:'https://evil.test/other'});const body=await response.json();
 assert.equal(response.status,200);assert.equal(body.state,'ready');const url=new URL(body.streamHref,'https://novi.test');
 assert.equal(url.pathname,'/watch/25/2');assert.equal(url.searchParams.get('resumePosition'),'85');assert.equal(url.searchParams.get('resumeSource'),'1');
 assert.equal(url.searchParams.has('token'),false);assert.equal(url.searchParams.has('delivery'),false);assert.notEqual(url.searchParams.get('resume'),'0');
 assert.deepEqual(f.calls,[['device','viewer','phone'],['history','viewer','movie:10'],['download',25]]);assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.equal(f.state.settingsReads,1);
});
test('authentication and device ownership precede history and provider access',async()=>{
 for(const [overrides,status] of [[{user:null},401],[{device:false},403]]){const f=fixture(overrides);assert.equal((await f.request()).status,status);assert.ok(!f.calls.some(call=>call[0]==='history'||call[0]==='download'));}
});

test('resume skips a known unsupported HEVC copy for direct playback without rejecting the file household-wide',async()=>{
 const values={device:{profile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]}},download:{id:25,ready:true,name:"Example.HEVC",files:[{id:2,streamable:true,name:"Example.x265.mp4"}]}};
 assert.equal((await(await fixture(values).request()).json()).state,'missing');
 assert.equal((await(await fixture({...values,directStreaming:false}).request()).json()).state,'ready','Novi conversion remains eligible');
});

test('a mapped H.264 MKV resumes on an MP4-only browser when TorBox can deliver it', async () => {
 const hash='a'.repeat(40), name='Example.S02E06.720p.WEBRip.x264.mkv';
 const file={id:2,name,size:100,streamable:true};
 const version={torrent_id:25,file_id:2,hash,file_path:name,file_size:100};
 const f=fixture({
   sourceItem:'item_series_tvdb_10_s2_e6',
   device:{id:'phone',profile:{directPlayProfiles:[{container:['mp4'],videoCodecs:['h264'],audioCodecs:['aac']}]}},
   manualLibrary:{versions:[version],defaultEdition:null}, providerStreaming:true,
   download:{id:25,hash,ready:true,name:'Example.S02.720p.x264',files:[file]},
 });
 Object.assign(f.state.history[0], {key:'series:10:s2:e6',mediaType:'series',seasonNumber:2,episodeNumber:6,
   playbackHref:'/watch/25/2?tvdbId=10&mediaType=series&name=Example&season=2&episode=6'});
 const target={mediaType:'series',season:2,episode:6};
 const response=await f.request(target);
 assert.equal(response.status,200);
 const url=new URL((await response.json()).streamHref,'https://novi.test');
 assert.equal(url.pathname,'/watch/25/2');
 assert.equal(url.searchParams.get('resumePosition'),'85');
 assert.equal(url.searchParams.has('manual'),false);
 assert.equal(f.state.streamingChecks,1);
 f.state.providerStreaming=false;
 assert.equal((await f.request(target)).status,409);
});
test('English-only resume skips a foreign-tagged saved file', async () => {
  const download = { id: 25, ready: true, name: "Example.1080p.WEB-DL", files: [
    { id: 2, streamable: true, name: "Example.1080p.WEB-DL.FRENCH.mp4" },
  ] };
  const options = { download, directStreaming: false };
  assert.equal((await (await fixture({ ...options, releaseLanguage: "english" }).request()).json()).state, "missing");
  assert.equal((await (await fixture({ ...options, releaseLanguage: "any" }).request()).json()).positionSeconds, 85);
});
test('completed, cross-title, cross-episode and arbitrary stored URLs cannot resume',async()=>{
 for(const mutate of [s=>s.completed=true,s=>s.playbackHref='https://evil.test/video',s=>s.playbackHref='/watch/25/2?tvdbId=11&mediaType=movie&name=Other',s=>{Object.assign(s,{key:'series:10:s1:e2',mediaType:'series',seasonNumber:1,episodeNumber:2,playbackHref:'/watch/25/2?tvdbId=10&mediaType=series&name=Example&season=1&episode=3'});}]){
 const f=fixture();mutate(f.state.history[0]);const series=f.state.history[0].mediaType==='series';assert.equal((await(await f.request(series?{mediaType:'series',season:1,episode:2}:{})).json()).state,'missing');assert.ok(!f.calls.some(call=>call[0]==='download'));
 }
});
test('only gone or unusable files fall through; unfinished sources stay pinned and outages remain errors',async()=>{
 const sourceOutage=await fixture({sourceError:new Error('Cloud source unavailable')}).request();assert.equal(sourceOutage.status,503);assert.notEqual((await sourceOutage.json()).state,'missing');
 const wrongSource=fixture({sourceItem:'item_movie_tvdb_99'});assert.equal((await(await wrongSource.request()).json()).state,'missing');assert.ok(!wrongSource.calls.some(call=>call[0]==='download'));
 for(const download of [null,{id:25,ready:true,files:[]},{id:25,ready:true,files:[{id:2,streamable:false}]}]) assert.equal((await(await fixture({download}).request()).json()).state,'missing');
 const waiting=await(await fixture({download:{id:25,ready:false,files:[]}}).request()).json();assert.equal(waiting.state,'preparing');assert.equal(waiting.jobId,'25');
 const response=await fixture({error:new ProviderError(503,56)}).request();assert.equal(response.status,503);assert.equal(response.headers.get('retry-after'),'56');assert.notEqual((await response.json()).state,'missing');
});
test('local resume verifies the stored file, keeps pending imports pinned, and distinguishes missing from worker failure',async()=>{
 for(const [override,expected,status] of [[{},'ready',200],[{exists:false},'missing',200],[{asset:{state:'importing'}},'preparing',200],[{error:new ProviderError(404)},'missing',200],[{error:new ProviderError(503)},undefined,503]]){
 const f=fixture(override);f.state.history[0].playbackHref='/watch/local/11111111-1111-4111-8111-111111111111?tvdbId=10&mediaType=movie&name=Example';const response=await f.request();assert.equal(response.status,status);assert.equal((await response.json()).state,expected);
 }
});

 test('resume validates cloud source ownership and saved progress without SQLite',async()=>{
 const f=fixture({noDatabase:true});const response=await f.request();assert.equal(response.status,200);assert.equal((await response.json()).positionSeconds,85);
 const denied=fixture({noDatabase:true,device:false});assert.equal((await denied.request()).status,403);assert.ok(!denied.calls.some(call=>call[0]==='history'));
 const foreign=fixture({noDatabase:true,sourceItem:'item_movie_tvdb_99'});assert.equal((await(await foreign.request()).json()).state,'missing');assert.ok(!foreign.calls.some(call=>call[0]==='download'));
});

test('AirLock replaces a different previous TorBox copy while preserving the resume position', async()=>{
 const f=fixture({airlock:{state:'ready',streamHref:'/watch/99/4'},download:{id:99,ready:true,files:[{id:4,streamable:true}]}});
 const response=await f.request();assert.equal(response.status,200);const body=await response.json();
 const url=new URL(body.streamHref,'https://novi.test');assert.equal(url.pathname,'/watch/99/4');assert.equal(url.searchParams.get('resumePosition'),'85');
 assert.ok(f.calls.some(call=>call[0]==='register'&&call[1]===99&&call[2]===4));
});

test('successful resume records its bypass with safe selected-file identifiers',async()=>{
 const f=fixture({verificationDelay:20}); const response=await f.request(); assert.equal(response.status,200);
 assert.equal(f.traces.length,1); assert.equal(f.traces[0].detail.mode,'resume');
 assert.equal(f.traces[0].detail.indexersContacted,false); assert.equal(f.traces[0].detail.torrentId,25);
 assert.equal(f.traces[0].detail.fileId,2); assert.equal(f.traces[0].userId,'viewer');
 assert.ok(f.traces[0].detail.elapsedMs>=15, 'resume timing includes file verification');
 assert.equal(f.traces[0].detail.attemptId,response.headers.get('x-novi-request-id'));
 assert.doesNotMatch(JSON.stringify(f.traces),/token=secret|streamHref/);
});

test('hosted resume lookup uses the authenticated account and requested progress key', async () => {
 const filters=[];
 const query={select(column){assert.equal(column,'record');return this;},eq(column,value){filters.push([column,value]);return this;},
   async maybeSingle(){return {data:{record:{key:'series:10:s1:e2',positionSeconds:85}},error:null};}};
 const client={from(table){assert.equal(table,'novi_playback_progress');return query;}};
 const {cloudReadProgress}=compile('../modules/accounts/personal-data-cloud.ts', {
   './supabase-server':{createSupabaseServerClient:async()=>client,getNoviUser:async()=>({id:'viewer'})},
 });
 const saved=await cloudReadProgress('viewer','series:10:s1:e2');
 assert.equal(saved.accountId,'viewer');
 assert.equal(saved.positionSeconds,85);
 assert.deepEqual(filters,[['user_id','viewer'],['progress_key','series:10:s1:e2']]);
 await assert.rejects(cloudReadProgress('other','series:10:s1:e2'), /signed-in account changed/);
 assert.equal(filters.length,2);
});


test('manual editions resume the same file even when another torrent is AirLock protected', async () => {
 const hash='a'.repeat(40), file={id:2,name:'Example.Extended.1080p.mp4',size:100,streamable:true};
 const version={torrent_id:25,file_id:2,hash,file_path:file.name,file_size:file.size};
 const f=fixture({directStreaming:false,manualLibrary:{versions:[version],defaultEdition:'theatrical'},download:{id:25,hash,ready:true,name:'Example',files:[file]},airlock:{state:'ready',streamHref:'/watch/99/4'}});
 const response=await f.request();assert.equal(response.status,200);
 const body=await response.json();assert.equal(new URL(body.streamHref,'https://novi.test').pathname,'/watch/25/2');
 assert.equal(body.positionSeconds,85);assert.equal(f.state.airlockChecks,undefined);
 f.state.download=null;
 const unavailable=await f.request();assert.equal(unavailable.status,409);
 assert.match((await unavailable.json()).type,/saved_version_unavailable$/);
});


test('resume retains manual playback for a validated named default without switching the viewed source', async () => {
 const hash = 'a'.repeat(40), file = { id: 2, name: 'Example.2020.2160p.x265.10bit.HDR.mkv', size: 100, streamable: true };
 const version = { id: 'chosen', edition: 'extended', torrent_id: 25, file_id: 2, hash, file_path: file.name, file_size: file.size };
 const f = fixture({ manualLibrary: { versions: [version], defaultEdition: 'extended', defaultVersionId: 'chosen', defaultSourceHash: hash }, download: { id: 25, hash, ready: true, name: file.name, files: [file] } });
 const response = await f.request(); assert.equal(response.status, 200);
 const body = await response.json(), url = new URL(body.streamHref, 'https://novi.test');
 assert.equal(url.pathname, '/watch/25/2'); assert.equal(url.searchParams.get('manual'), '1'); assert.equal(body.positionSeconds, 85);
 f.state.manualLibrary.defaultVersionId = 'another-source';
 const strict = await f.request(); assert.equal(strict.status, 409, 'an unselected source retains normal format checks');
 f.state.history[0].playbackHref += '&manual=1';
 const explicit = await f.request(); assert.equal(explicit.status, 200, 'an existing explicit manual session remains resumable after changing the default');
 assert.equal(new URL((await explicit.json()).streamHref, 'https://novi.test').searchParams.get('manual'), '1');
});
