import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
const item={tvdbId:42,mediaType:'movie',name:'Fixture',imageUrl:null,year:'2026',overview:null,href:'/tv/title/movie/42'};
async function load(path,deps){const exports={};const code=ts.transpileModule(await readFile(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in deps,name);return deps[name];},Response,URL,Promise,Set,Number});return exports;}
test('TV section API authorizes first, binds reads to the caller and never exposes raw failures',async()=>{
  let user=null,fail=false;const calls=[];
  const api=await load('app/api/v1/tv/browse/route.ts',{'@/modules/accounts/supabase-server':{getNoviUser:async()=>user},'@/app/tv/home-data':{loadTvBrowseSection:async(...args)=>{calls.push(args);if(fail)throw new Error('secret upstream URL');return {section:'watchlist',rails:[]};}},'@/app/tv/interface-model':{boundedPage:value=>Number(value||0)}});
  const request=query=>api.GET(new Request('http://fixture/api/v1/tv/browse?'+query));
  assert.equal((await request('section=watchlist')).status,401);assert.equal(calls.length,0);user={id:'viewer-A'};
  assert.equal((await request('section=watchlist&expectedUserId=viewer-B')).status,409);assert.equal(calls.length,0);
  assert.equal((await request('view=watchlist&section=discovery')).status,400);assert.equal((await request('section=artwork&mediaType=movie&tvdbId=bad')).status,400);assert.equal(calls.length,0);
  const result=await request('section=watchlist&userId=viewer-B');assert.equal(result.status,200);assert.equal(calls[0][0],'viewer-A');assert.equal((await result.json()).userId,'viewer-A');assert.equal(result.headers.get('cache-control'),'private, no-store');
  fail=true;const error=await request('section=watchlist');assert.equal(error.status,503);assert.doesNotMatch(await error.text(),/secret|upstream/);
});
test('server sections preserve caller scope, bounded pages and continuation rules without discovery dependencies',async()=>{
  const calls=[];let configured=true;
  const catalog={...item,slug:null,releaseDate:null,score:0};const saved=Array.from({length:85},(_,index)=>({...catalog,tvdbId:index+1,mediaType:index%2?'series':'movie'}));
  const api=await load('app/tv/home-data.ts',{
    '../featured-picks':await import('../app/featured-picks.ts'),
    '@/modules/watchlist/store':{listWatchlist:async owner=>{calls.push(['watchlist',owner]);return saved;}},
    '@/modules/playback/progress-store':{listPlaybackProgress:async owner=>{calls.push(['progress',owner]);return [{mediaType:'movie'},{mediaType:'series'}];}},
    '@/modules/playback/continue-store':{readContinueDismissals:async owner=>{calls.push(['dismissals',owner]);return {fixture:true};}},
    '@/modules/tvdb/client':{TvdbClient:class{async discover(){calls.push(['discovery']);return {trendingPool:saved,newReleases:saved};}async getBackdrop(type,id){calls.push(['artwork',type,id]);return {imageUrl:'fixture'};}}},
    '@/modules/tvdb/config':{getTvdbConfiguration:()=>({configured})},'@/modules/discovery/trending':{rankTrending:items=>items},'@/modules/discovery/household':{householdPlays:async()=>({current:{},previous:{}})},'@/modules/runtime':{getRuntimeBindings:()=>({})},'@/modules/persistence':{},
    '../home-personal-rows':{watchlistCatalogItem:item=>[item],resolveContinueWatching:async(history,pool,_detail,_local,dismissals)=>{assert.equal(pool.length,0);assert.equal(history.length,1);assert.equal(history[0].mediaType,'series');assert.equal(dismissals.fixture,true);return [{...item,mediaType:'series',title:{overview:'Fresh episode'},target:{kind:'episode',seasonNumber:2,episodeNumber:3},label:'Resume episode'}];}},
    './browse-model':await import('../app/tv/browse-model.ts'),'./interface-model':await import('../app/tv/interface-model.ts'),
  });
  const row=await api.loadTvBrowseSection('viewer-A','movie','watchlist');assert.equal(row.rails[0].items.length,12);assert.ok(row.rails[0].items.every(item=>item.mediaType==='movie'));assert.deepEqual(calls,[['watchlist','viewer-A']]);calls.length=0;
  const grid=await api.loadTvBrowseSection('viewer-B','watchlist','watchlist',{offset:6000});assert.equal(grid.grid.offset,60);assert.equal(grid.grid.items.length,25);assert.equal(grid.grid.total,85);assert.deepEqual(calls,[['watchlist','viewer-B']]);calls.length=0;
  const continuation=await api.loadTvBrowseSection('viewer-A','series','continue');assert.match(continuation.rails[0].items[0].href,/season=2&episode=3/);assert.deepEqual(calls,[['progress','viewer-A'],['dismissals','viewer-A']]);calls.length=0;
  const discovery=await api.loadTvBrowseSection('viewer-A','home','discovery');assert.equal(discovery.featured.length,8);assert.equal(new Set(discovery.featured.map(item=>item.mediaType+':'+item.tvdbId)).size,8);assert.ok(discovery.featured.every(item=>item.href.startsWith('/tv/title/')));calls.length=0;
  configured=false;const unavailable=await api.loadTvBrowseSection('viewer-A','home','discovery');assert.match(unavailable.notice,/Catalog setup/);assert.equal(calls.length,0);
});
