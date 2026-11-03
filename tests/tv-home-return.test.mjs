import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import {readTvHomeCache,saveTvHomeSection,clearTvHomeCache,saveTvFeatureArt,readTvFeatureArt,refreshTvBrowse,tvBrowseRefreshEvent} from '../app/tv/home-cache.ts';
import {ensureTvFocusVisible,tvFocusGap} from '../app/tv/focus-viewport.ts';
import {nextRegionTarget} from '../app/tv/region-navigation.ts';
import {selectSeriesPlayback} from '../app/series-playback.ts';
import {tvActionTitle,tvEpisodeTarget} from '../app/tv/title-model.ts';
const item={mediaType:'series',tvdbId:42,name:'Series',year:'2026',imageUrl:'https://example.test/poster',overview:'Description',href:'/tv/title/series/42?season=9&episode=9',play:{target:{seasonNumber:9,episodeNumber:9},title:{secret:'not presentation'}}};
function storage(){const values=new Map();return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};}
const data=(section)=>({section,rails:[{id:section==='discovery'?'trending':section,title:'Titles',items:[item]}],...(section==='discovery'?{featured:[item]}:{})});

test('Home cache restores bounded presentation for the same owner, never playback contexts or stale episode links',()=>{
 const store=storage();saveTvHomeSection(store,'alice',data('continue'),1000);saveTvHomeSection(store,'alice',data('discovery'),2000);
 const cached=readTvHomeCache(store,'alice',2000+2*60*60*1000);assert.equal(cached.discovery.featured[0].name,'Series');assert.equal(cached.continue.rails[0].items[0].href,'/tv/title/series/42');assert.equal(cached.continue.rails[0].items[0].play,undefined);assert.doesNotMatch(JSON.stringify(cached),/secret|target/);
 assert.deepEqual(readTvHomeCache(store,'bob',2100),{});assert.equal(store.values.size,0);
});
test('each Home section expires independently and invalid/blocked storage fails closed',()=>{
 const store=storage();saveTvHomeSection(store,'alice',data('discovery'),1000);const fourHours=4*60*60*1000;saveTvHomeSection(store,'alice',data('watchlist'),fourHours);
 const cached=readTvHomeCache(store,'alice',fourHours+1001);assert.equal(cached.discovery,undefined);assert.ok(cached.watchlist);
 assert.deepEqual(readTvHomeCache(store,'alice',2*fourHours+1),{});assert.deepEqual(readTvHomeCache(null,'alice'),{});
 for(const raw of ['bad','null','x'.repeat(250001)]){store.setItem('novi:tv-home-snapshot:v1',raw);assert.deepEqual(readTvHomeCache(store,'alice'),{});}
 const blocked={getItem(){throw new Error('Blocked');},setItem(){throw new Error('Blocked');},removeItem(){throw new Error('Blocked');}};
 assert.deepEqual(readTvHomeCache(blocked,'alice'),{});assert.doesNotThrow(()=>saveTvHomeSection(blocked,'alice',data('discovery')));
 saveTvHomeSection(store,'alice',{section:'discovery',rails:[{id:'trending',title:'Titles',items:Array(200).fill({...item,href:'javascript:alert(1)'})}],featured:Array(200).fill(item)},1000);
 const bounded=readTvHomeCache(store,'alice',1001);assert.equal(bounded.discovery.rails[0].items.length,12);assert.equal(bounded.discovery.featured.length,8);assert.ok(bounded.discovery.rails[0].items.every(item=>item.href.startsWith('/tv/title/')));
});
test('featured artwork is bounded, expiring and account scoped; account rejection clears both caches',()=>{
 const store=storage();for(let i=1;i<=20;i++)saveTvFeatureArt(store,'alice',`movie:${i}`,'https://example.test/art',1000);
 assert.equal(Object.keys(readTvFeatureArt(store,'alice',1100)).length,8);assert.deepEqual(readTvFeatureArt(store,'bob',1100),{});assert.deepEqual(readTvFeatureArt(store,'alice',4*60*60*1000+1001),{});
 clearTvHomeCache(store);assert.equal(store.values.size,0);
});
test('browse refresh is handled without a document reload and falls back when no browse screen is mounted',()=>{
 const view=new EventTarget();assert.equal(refreshTvBrowse(view),false);view.addEventListener(tvBrowseRefreshEvent,event=>event.preventDefault());assert.equal(refreshTvBrowse(view),true);
});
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
 vm.runInNewContext(code,{exports,require:name=>dependencies[name],Response,Set,Number,Promise});
 const post=body=>exports.POST(new Request('http://fixture/api/v1/tv/play-target',{method:'POST',body:JSON.stringify(body)}));
 assert.equal((await post({})).status,401);assert.equal(calls,0);user={id:'alice'};assert.equal((await post({expectedUserId:'bob'})).status,409);assert.equal(calls,0);
 assert.equal((await post({expectedUserId:'alice',mediaType:'series',tvdbId:-1})).status,400);assert.equal(calls,0);
 const body={expectedUserId:'alice',mediaType:'series',tvdbId:42};let response=await post(body);assert.match(response.headers.get('cache-control'),/private.*no-store/);assert.equal((await response.json()).target.episodeNumber,1);
 history.push({key:'series:42:s1:e1',mediaType:'series',tvdbId:42,completed:true});response=await post(body);assert.equal((await response.json()).target.episodeNumber,2,'the next press reads fresh watched progress');
 fail=true;response=await post(body);assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/private URL/);
});

test('featured Play primes immediately, coalesces presses and only acquires the fresh resolved episode',async()=>{
 const effects=[],calls=[];let resolveTarget,launched,fetchSignal;
 const controller=new AbortController();
 const dependencies={
  react:{useMemo:fn=>fn(),useRef:current=>({current}),useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect:fn=>effects.push(fn)},'react/jsx-runtime':jsx,
  'next/link':{default:()=>null},'../watch/playback-launcher':{usePlaybackLauncher:()=>({launch(_context,acquire){calls.push('prime');launched=acquire(()=>{},controller.signal);return launched;},cancel(){controller.abort();}})},
  '../acquisition-client':{contextFor:(title,target)=>({...title,...target}),acquireWatch:async(_title,target)=>{calls.push(`acquire:${target.seasonNumber}:${target.episodeNumber}`);return '/watch/1/2';}},'../playback-history':{playbackHref:(href,context)=>`${href}?episode=${context.episodeNumber}`},
  './controls':{TvButton:()=>null,TvStatus:()=>null},'./home-cache':{readTvFeatureArt:()=>({}),tvSessionStorage:()=>null},'./browse-model':{browseKey:item=>`${item.mediaType}:${item.tvdbId}`},'./artwork':{TvArtwork:()=>null},'./icons':{TvIcon:()=>null},
 };
 const exports={},code=ts.transpileModule(await readFile(new URL('../app/tv/featured-carousel.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>name.endsWith('.module.css')?{default:{}}:dependencies[name],AbortController,DOMException,Number,Error,setTimeout,clearTimeout,fetch:(_url,options)=>{calls.push('target');fetchSignal=options.signal;assert.equal(JSON.parse(options.body).expectedUserId,'alice');return new Promise(resolve=>{resolveTarget=resolve;});}});
 const tree=exports.TvFeaturedCarousel({owner:'alice',items:[item]});
 function find(node,key){if(Array.isArray(node))return node.map(child=>find(child,key)).find(Boolean);if(!node?.props)return null;return node.props['data-tv-key']===key?node:find(node.props.children,key);}
 const play=find(tree,'play');assert.ok(play);assert.equal(calls.length,0,'browsing must not resolve/acquire media');
 play.props.onClick();play.props.onClick();assert.deepEqual(calls,['prime','target']);
 resolveTarget(Response.json({userId:'alice',title:{...item,year:null},target:{kind:'episode',seasonNumber:2,episodeNumber:3}}));
 assert.equal(await launched,'/watch/1/2?episode=3');assert.deepEqual(calls,['prime','target','acquire:2:3']);assert.equal(fetchSignal.aborted,false);
 await new Promise(resolve=>setImmediate(resolve));
 // Simulate another press followed by unmount while target resolution is pending.
 play.props.onClick();effects[0]()();assert.equal(fetchSignal.aborted,true);
 resolveTarget(Response.json({userId:'alice',title:item,target:{kind:'episode',seasonNumber:9,episodeNumber:9}}));
 await assert.rejects(launched,/Cancelled/);assert.equal(calls.filter(call=>call.startsWith('acquire:')).length,1);
});
