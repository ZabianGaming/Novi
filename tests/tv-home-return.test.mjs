import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import {ensureTvFocusVisible,tvFocusGap} from '../app/tv/focus-viewport.ts';
import {nextRegionTarget} from '../app/tv/region-navigation.ts';
import {selectSeriesPlayback} from '../app/series-playback.ts';
import {tvActionTitle,tvEpisodeTarget} from '../app/tv/title-model.ts';
import * as httpProblem from "../modules/http/problem.ts";

test('remote vertical navigation skips secondary carousel controls, while Right from More info reaches them',()=>{
 const items=[{target:'home',region:'navigation',key:'home'},...['play','details','previous','next','pause'].map((target,index)=>({target,region:'browse-actions',key:target,secondary:index>=2})),{target:'card',region:'rail',key:'card'}],memory=new Map();
 assert.equal(nextRegionTarget('home',items,memory,'ArrowDown'),'play');assert.equal(nextRegionTarget('details',items,memory,'ArrowRight'),'previous');assert.equal(nextRegionTarget('previous',items,memory,'ArrowLeft'),'details');
 assert.equal(nextRegionTarget('play',items,memory,'ArrowDown'),'card');assert.equal(nextRegionTarget('card',items,memory,'ArrowUp'),'play');
 nextRegionTarget('details',items,memory,'ArrowRight');assert.equal(nextRegionTarget('pause',items,memory,'ArrowDown'),'card');assert.equal(nextRegionTarget('card',items,memory,'ArrowUp'),'details');
});
test('focus reserves bottom breathing room for cards and episode controls without moving a player/dialog',()=>{
 for(const height of [720,1080])for(const itemHeight of [64,420]){
  let top=height-itemHeight;const view={innerHeight:height,scrollBy:(_x,delta)=>{top-=delta;}},doc={querySelector:()=>({getBoundingClientRect:()=>({bottom:104})})},element={closest:()=>null,getBoundingClientRect:()=>({top,bottom:top+itemHeight})};
  ensureTvFocusVisible(element,view,doc);assert.ok(Math.abs(top+itemHeight-(height-tvFocusGap(height)))<.01);assert.ok(top>=120);
  element.closest=()=>({});const before=top;ensureTvFocusVisible(element,view,doc);assert.equal(top,before);
 }
});

test('feature playback uses the same fresh resume/next/release/specials rules as title details',()=>{
 const title={mediaType:'series',tvdbId:42,name:'Series',year:null},episode=(seasonNumber,episodeNumber,releaseDate='2020-01-01')=>({kind:'episode',seasonNumber,episodeNumber,episodeTvdbId:episodeNumber,episodeName:'Episode',releaseDate});
 const episodes=[episode(0,1),episode(1,2),episode(1,1),episode(1,3,'2999-01-01')];
 assert.equal(selectSeriesPlayback(title,episodes,[]).target.episodeNumber,1);assert.equal(selectSeriesPlayback(title,episodes,[]).target.seasonNumber,1);
 const watched={key:'series:42:s1:e1',mediaType:'series',tvdbId:42,completed:true,watchedAt:'2026-11-02'};
 assert.equal(selectSeriesPlayback(title,episodes,[watched]).target.episodeNumber,2);
 const progress={...watched,key:'series:42:s1:e2',completed:false,playbackHref:'/watch/1/2',positionSeconds:120,durationSeconds:1000,seasonNumber:1,episodeNumber:2};
 assert.match(selectSeriesPlayback(title,episodes,[watched,progress]).label,/Resume S1 E2/);
 assert.equal(selectSeriesPlayback(title,[episodes[3]],[]),null);assert.equal(selectSeriesPlayback(title,[episodes[3]],[],()=>true).target.episodeNumber,3);
});

test('feature Play target API authenticates and pins the owner before metadata reads, returning private fresh targets',async()=>{
 let user=null,calls=0,fail=false;const history=[],detail={mediaType:'series',tvdbId:42,name:'Series',year:null,genres:[],seasons:[{seasonNumber:1,episodes:[{tvdbId:1,seasonNumber:1,episodeNumber:1,name:'One',aired:'2020-01-01'},{tvdbId:2,seasonNumber:1,episodeNumber:2,name:'Two',aired:'2020-01-01'}]}]};
 const dependencies={'@/modules/accounts/supabase-server':{getNoviUser:async()=>user},'@/modules/tvdb/client':{TvdbClient:class{async getTitle(){calls++;if(fail)throw new Error('private URL');return detail;}}},'@/modules/playback/progress-store':{listPlaybackProgress:async owner=>{assert.equal(owner,'alice');return history;}},'@/modules/runtime':{getRuntimeBindings:()=>({})},'@/modules/persistence':{},'@/modules/tvdb/release':{isUpcomingRelease:()=>false},'@/app/series-playback':{selectSeriesPlayback},'@/app/tv/title-model':{tvActionTitle,tvEpisodeTarget}};
 const exports={},code=ts.transpileModule(await readFile(new URL('../app/api/v1/tv/play-target/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>name === "@/modules/http/problem" ? httpProblem : dependencies[name],Response,Set,Number,Promise});
 const post=body=>exports.POST(new Request('http://fixture/api/v1/tv/play-target',{method:'POST',body:JSON.stringify(body)}));
 assert.equal((await post({})).status,401);assert.equal(calls,0);user={id:'alice'};assert.equal((await post({expectedUserId:'bob'})).status,409);assert.equal(calls,0);
 assert.equal((await post({expectedUserId:'alice',mediaType:'series',tvdbId:-1})).status,400);assert.equal(calls,0);
 const body={expectedUserId:'alice',mediaType:'series',tvdbId:42};let response=await post(body);assert.match(response.headers.get('cache-control'),/private.*no-store/);assert.equal((await response.json()).target.episodeNumber,1);
 history.push({key:'series:42:s1:e1',mediaType:'series',tvdbId:42,completed:true});response=await post(body);assert.equal((await response.json()).target.episodeNumber,2,'the next press reads fresh watched progress');
 fail=true;response=await post(body);assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/private URL/);
});

