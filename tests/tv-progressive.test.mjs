import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
import {createTvBrowseLoader} from '../app/tv/progressive-loader.ts';
import {progressiveBrowseReady} from '../app/tv/browse-focus.ts';
import {captureProgressiveFocus,restoreProgressiveFocus} from '../app/tv/progressive-focus.ts';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const item={tvdbId:42,mediaType:'movie',name:'Fixture',imageUrl:null,year:'2026',overview:null,href:'/tv/title/movie/42'};
function fixture(options={}){
  const pending=[],data=[],errors=[],accounts=[],loading=[];
  const loader=createTvBrowseLoader({owner:'viewer-A',view:'home',onLoading:section=>loading.push(section),onData:value=>data.push(value),onError:section=>errors.push(section),onAccountChanged:status=>accounts.push(status),request:(url,init)=>new Promise(resolve=>pending.push({url,init,section:new URL(url,'http://fixture').searchParams.get('section'),resolve})),...options});
  return {loader,pending,data,errors,accounts,loading};
}
function response(section,items=[],userId='viewer-A'){return Response.json({userId,section,...(section==='artwork'?{artwork:null}:{rails:[{id:section,title:section,items}]})});}

test('TV browse starts independent requests; a slow Continue row cannot block Watchlist or discovery',async()=>{
  const f=fixture({view:'movie'});try{
    f.loader.start();f.loader.start();assert.deepEqual(f.pending.map(entry=>entry.section),['continue','watchlist','discovery']);
    for(const entry of f.pending){assert.match(entry.url,/expectedUserId=viewer-A/);assert.equal(entry.init.cache,'no-store');}
    f.pending[1].resolve(response('watchlist',[item]));await flush();assert.deepEqual(f.data.map(value=>value.section),['watchlist']);
    assert.equal(f.pending[3].section,'artwork');
    f.pending[2].resolve(response('discovery',[{...item,tvdbId:99}]));await flush();assert.deepEqual(f.data.map(value=>value.section),['watchlist','discovery']);
    assert.equal(f.pending.filter(entry=>entry.section==='artwork').length,1);
    f.pending[0].resolve(response('continue'));f.pending[3].resolve(response('artwork'));await flush();
    assert.equal(f.pending.length,4);assert.equal(f.errors.length,0);
  }finally{f.loader.dispose();}
});
test('a failed section retries independently and an abandoned response never overwrites its replacement',async()=>{
  const f=fixture({timeoutMs:25});try{
    f.loader.start();f.pending[1].resolve(response('watchlist'));f.pending[2].resolve(response('discovery'));await flush();
    await new Promise(resolve=>setTimeout(resolve,40));assert.deepEqual(f.errors,['continue']);assert.equal(f.pending[0].init.signal.aborted,true);
    f.loader.retry('continue');f.loader.retry('continue');assert.equal(f.pending.length,4);
    f.pending[0].resolve(response('continue',[{...item,name:'Late old result'}]));f.pending[3].resolve(response('continue'));await flush();
    assert.equal(f.data.filter(value=>value.section==='continue').length,1);assert.deepEqual(f.data.at(-1).rails[0].items,[]);
  }finally{f.loader.dispose();}
});
test('unmount and account changes abort all remaining section work',async()=>{
  const f=fixture();f.loader.start();f.loader.dispose();for(const request of f.pending){assert.equal(request.init.signal.aborted,true);request.resolve(response(request.section));}await flush();assert.equal(f.data.length,0);assert.equal(f.errors.length,0);
  for(const scenario of ['wrong-owner','unauthorized']){
    const next=fixture();next.loader.start();next.pending[1].resolve(scenario==='wrong-owner'?response('watchlist',[item],'viewer-B'):new Response(null,{status:401}));await flush();
    assert.deepEqual(next.accounts,[scenario==='wrong-owner'?409:401]);assert.equal(next.data.length,0);assert.ok(next.pending.every(entry=>entry.init.signal.aborted));next.loader.dispose();
  }
});
test('malformed section payloads fail visibly without applying them',async()=>{
  const f=fixture();try{f.loader.start();f.pending[0].resolve(Response.json({userId:'viewer-A',section:'continue',rails:[null]}));await flush();assert.deepEqual(f.errors,['continue']);assert.equal(f.data.length,0);}finally{f.loader.dispose();}
});
test('watchlist-only browsing makes one bounded page request and no backdrop request',async()=>{
  const f=fixture({view:'watchlist',offset:30});try{f.loader.start();assert.equal(f.pending.length,1);assert.match(f.pending[0].url,/offset=30/);f.pending[0].resolve(Response.json({userId:'viewer-A',section:'watchlist',grid:{items:[item],offset:30,total:31}}));await flush();assert.equal(f.pending.length,1);assert.equal(f.data[0].grid.offset,30);}finally{f.loader.dispose();}
});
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
test('progressive Back restoration waits for its saved row rather than choosing an early unrelated title',()=>{
  let complete=false,ready=true,exists=false;
  const root={getAttribute:name=>name==='data-tv-browse-complete'?String(complete):String(ready),querySelectorAll:()=>exists?[{getAttribute:name=>name==='data-tv-region'?'rail:Continue Watching':null,querySelectorAll:()=>[{getAttribute:()=> 'series:42',matches:()=>false}]}]:[]};
  const saved={group:'rail:Continue Watching',key:'series:42'};
  assert.equal(progressiveBrowseReady(root,null),true);assert.equal(progressiveBrowseReady(root,saved),false);exists=true;assert.equal(progressiveBrowseReady(root,saved),true);exists=false;ready=false;complete=true;assert.equal(progressiveBrowseReady(root,saved),true);
});
test('late sections preserve the active visual anchor but yield to input or an open player',()=>{
  let top=300,scroll=0,modal=false;const element={isConnected:true,getBoundingClientRect:()=>({top}),closest:()=>null,getAttribute:()=>null},doc={activeElement:element,querySelector:()=>modal?{}:null,defaultView:{scrollBy:(_x,y)=>scroll+=y}},root={ownerDocument:doc,contains:value=>value===element};
  const saved=captureProgressiveFocus(root,1);top=100;restoreProgressiveFocus(saved,root,1);assert.equal(scroll,-200);
  restoreProgressiveFocus(saved,root,2);assert.equal(scroll,-200);modal=true;restoreProgressiveFocus(saved,root,1);assert.equal(scroll,-200);assert.equal(captureProgressiveFocus(root,1),null);
});
test('retry focus enters its new card fully on screen rather than anchoring a tall card to the old button',()=>{
  let top=500;const body={},doc={activeElement:body,body,querySelector:selector=>selector==='header'?{getBoundingClientRect:()=>({bottom:104})}:null,defaultView:{innerHeight:720,scrollBy:(_x,y)=>{top-=y;}}};
  const card={isConnected:true,getBoundingClientRect:()=>({top,height:420}),focus(){doc.activeElement=card;}},group={getAttribute:()=> 'rail:Your Watchlist',querySelector:()=>card};
  const root={ownerDocument:doc,querySelectorAll:()=>[group]},saved={element:{isConnected:false},top:500,group:'rail:Your Watchlist',retry:'watchlist',epoch:1};
  restoreProgressiveFocus(saved,root,1);assert.equal(doc.activeElement,card);assert.ok(Math.abs(top-170.4)<.01);assert.ok(Math.abs(top+420-590.4)<.01);
});


test('Home leaves artwork to the independent featured carousel, not personal row arrivals',async()=>{
  const f=fixture();try{f.loader.start();for(const entry of [...f.pending])entry.resolve(response(entry.section,[item]));await flush();assert.equal(f.pending.length,3);assert.equal(f.errors.length,0);}finally{f.loader.dispose();}
});
