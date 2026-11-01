import assert from 'node:assert/strict';import test from 'node:test';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {parse} from 'node-html-parser';import {createLocalD1} from '../services/local-d1.mjs';
test('homepage first HTML includes owned watchlist and continuation rows in final order',async()=>{
 const root=await mkdtemp(join(tmpdir(),'novi-home-'));const db=createLocalD1(join(root,'test.sqlite3'));const originalFetch=globalThis.fetch;const old={key:process.env.TVDB_API_KEY,auth:process.env.NOVI_AUTH_DISABLED_FOR_TESTS};process.env.TVDB_API_KEY='fixture-home-tvdb-key';process.env.NOVI_AUTH_DISABLED_FOR_TESTS='1';
 globalThis.fetch=async(input)=>{const url=String(input);if(url.endsWith('/login'))return Response.json({status:'success',data:{token:'fixture'}});if(url.includes('/series/filter'))return Response.json({status:'success',data:[{id:101,name:'Series fixture',image:'/series.jpg',year:'2025',score:100}]});if(url.includes('/movies/filter'))return Response.json({status:'success',data:[{id:202,name:'Movie fixture',image:'/movie.jpg',year:'2025',score:90}]});throw new Error('No metadata fixture');};
 try{
 const {default:worker}=await import('../dist/server/index.js?home-first-paint');const request=(path,body)=>worker.fetch(new Request(`http://localhost${path}`,{method:body?'PUT':'GET',headers:body?{'content-type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}),{DB:db,ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});
 assert.equal((await request('/api/v1/watchlist',{mediaType:'movie',mediaId:'303',title:'Saved before first paint',imageUrl:null,year:'2020',metadata:{},starred:true})).status,200);
 assert.equal((await request('/api/v1/playback/progress',{key:'movie:404',tvdbId:404,mediaType:'movie',name:'Resume before first paint',year:'2021',playbackHref:'/title/movie/404',positionSeconds:75,durationSeconds:600,completed:false,watchedAt:'2026-10-13T12:00:00Z'})).status,200);
 await db.prepare("INSERT INTO user_watchlist(user_id,media_type,media_id,title,metadata_json,added_at) VALUES(?,?,?,?,?,?)").bind('other-user','movie','505','Foreign private title','{}','2026-10-13').run();
 assert.equal((await (await request('/api/v1/watchlist')).json()).items.length,1);
 const response=await request('/');assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/private.*no-store/);const html=await response.text();const document=parse(html);
 assert.match(document.querySelector('#watchlist')?.textContent||'',/Saved before first paint/);assert.match(document.querySelector('#continue-watching')?.textContent||'',/Resume before first paint/);assert.doesNotMatch(html,/Foreign private title/);
 assert.ok(document.querySelector('#watchlist [data-home-media-card]'));
 assert.ok(document.querySelector('#continue-watching [data-home-media-card] [role="progressbar"]'));
 assert.match(document.querySelector('#continue-watching a')?.getAttribute('href')||'',/^\/title\/movie\/404$/);
 assert.ok(html.indexOf('id="continue-watching"')<html.indexOf('id="watchlist"'));assert.ok(html.indexOf('id="watchlist"')<html.indexOf('id="trending"'));
 }finally{globalThis.fetch=originalFetch;for(const [name,value]of[['TVDB_API_KEY',old.key],['NOVI_AUTH_DISABLED_FOR_TESTS',old.auth]]){if(value===undefined)delete process.env[name];else process.env[name]=value;}db.close();await rm(root,{recursive:true,force:true});}
});
