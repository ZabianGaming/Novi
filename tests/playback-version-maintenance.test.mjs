import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import vm from "node:vm";
import ts from "typescript";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { createLocalD1 } from "../services/local-d1.mjs";
import { readVersions, readRejectedVersions, parseVersionItemKey, saveVersions, restoreVersions, versionItemKey, VersionStorageError } from "../modules/acquisition/version-store.ts";
import { saveVersionSuccess, successfulVersions } from "../modules/acquisition/version-success.ts";
import * as httpProblem from "../modules/http/problem.ts";
const scope="a".repeat(64), device="b".repeat(64), item="item_movie_tvdb_1", hash=n=>n.toString(16).padStart(40,"0");

test("SQLite restore/reset affect only rejected copies in the requested scope and clear their prior promotion",async()=>{
 const root=await mkdtemp(join(tmpdir(),"novi-restore-")), db=createLocalD1(join(root,"state.sqlite"));
 const previous=process.env.NOVI_SOURCE_STORE;process.env.NOVI_SOURCE_STORE="local";
 try {
  await saveVersionSuccess(db,scope,item,device,hash(1));
  await saveVersions(db,scope,item,[{hash:hash(3),candidate:{title:"Good",size:1}}],hash(1));
  await saveVersions(db,scope,item,[],hash(2));
  await saveVersions(db,scope,"item_movie_tvdb_2",[],hash(1));
  await saveVersions(db,"c".repeat(64),item,[],hash(1));
  await restoreVersions(db,scope,item,hash(1));
  assert.deepEqual((await readVersions(db,scope,item)).map(row=>[row.hash,row.rejected]).sort(),[[hash(2),true],[hash(3),false]]);
  assert.deepEqual(await successfulVersions(db,scope,item,device),[]);
  await restoreVersions(db,scope,item,null);await restoreVersions(db,scope,item,null);
  assert.deepEqual((await readVersions(db,scope,item)).map(row=>row.hash),[hash(3)]);
  assert.equal((await readVersions(db,scope,"item_movie_tvdb_2"))[0].rejected,true);
  assert.equal((await readVersions(db,"c".repeat(64),item))[0].rejected,true);
  await saveVersions(db,scope,item,[{hash:hash(1),candidate:{title:"Rechecked"}}]);
  assert.equal((await readVersions(db,scope,item))[0].rejected,false,"restored hash can be discovered again");
  await assert.rejects(restoreVersions(db,scope,item,"bad"),/Invalid/);
 }finally{await db.close();await rm(root,{recursive:true,force:true});if(previous===undefined)delete process.env.NOVI_SOURCE_STORE;else process.env.NOVI_SOURCE_STORE=previous;}
});

test("Supabase restore RPC is service-only, repeatable and isolated; active shortlist rows survive",async()=>{
 const pg=freshPGlite();
 try{
  await pg.exec("create role anon;create role authenticated;create role service_role bypassrls;");
  for(const file of ["202610190026_playback_versions.sql","202610200027_playback_version_success.sql","202610200028_restore_playback_versions.sql","202610200028_restore_playback_versions.sql"]) await pg.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),"utf8"));
  const save=(reject,server="server-one",target=item)=>pg.query("select public.novi_save_playback_versions($1,$2,$3,'[]'::jsonb,$4)",[server,scope,target,reject]);
  await pg.query("select public.novi_record_playback_version_success('server-one',$1,$2,$3,$4)",[scope,item,device,hash(1)]);
  await save(hash(1));await save(hash(2));await save(hash(1),"server-two");await save(hash(1),"server-one","item_series_tvdb_1_s1_e1");
  await pg.query("select public.novi_save_playback_versions('server-one',$1,$2,$3::jsonb,null)",[scope,item,JSON.stringify([{hash:hash(3),candidate:{title:"Good"}}])]);
  const restore=value=>pg.query("select public.novi_restore_playback_versions('server-one',$1,$2,$3)",[scope,item,value]);
  await pg.exec("set role authenticated");await assert.rejects(restore(hash(1)),/permission denied/);
  await pg.exec("reset role;set role service_role");await restore(hash(1));
  assert.equal((await pg.query("select * from public.novi_playback_version_success")).rows.length,0);
  assert.equal((await pg.query("select * from public.novi_playback_versions where server_id='server-one' and item_key=$1 and rejected",[item])).rows.length,1);
  await restore(null);await restore(null);
  assert.equal((await pg.query("select * from public.novi_playback_versions where not rejected")).rows.length,1);
  assert.equal((await pg.query("select * from public.novi_playback_versions where rejected")).rows.length,2);
  await assert.rejects(restore("bad"),/Invalid version/);
 }finally{await pg.close();}
});

function routeFixture(){
 const state={user:{id:"user"},scope,rows:[{hash:hash(1),candidate:{title:"Example.mp4",sourceUrl:"secret"},rejected:true,updatedAt:new Date().toISOString()}],calls:[],fail:false};
 const deps={
  "@/modules/accounts/supabase-server":{getNoviUser:async()=>state.user},
  "@/modules/runtime":{getRuntimeBindings:()=>({})},
  "@/modules/acquisition/version-store":{versionItemKey,VersionStorageError,versionAccountScope:async()=>state.scope,readVersions:async()=>{if(state.fail)throw new VersionStorageError();return state.rows;},restoreVersions:async(...args)=>{state.calls.push(args);state.rows=[];}},
 };
 const context={exports:{},Response,Request,URL,require:name=>name === "@/modules/http/problem" ? httpProblem : deps[name]};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/acquisition/versions/route.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return {state,route:context.exports,post:body=>context.exports.POST(new Request("https://novi.test/api",{method:"POST",body:JSON.stringify(body)})),get:query=>context.exports.GET(new Request(`https://novi.test/api?${query}`))};
}
test("maintenance routes authenticate, validate episode scope, sanitize output and derive account scope on the server",async()=>{
 const f=routeFixture();
 const r=await f.get("tvdbId=1&mediaType=movie");assert.equal(r.status,200);assert.doesNotMatch(JSON.stringify(await r.json()),/secret|sourceUrl/);assert.match(r.headers.get("cache-control"),/no-store/);
 for(const body of [{tvdbId:1,mediaType:"movie",action:["restore"]},{tvdbId:1,mediaType:"series",action:"reset"},{tvdbId:1,mediaType:"series",season:1,episode:-1,action:"reset"},{tvdbId:1,mediaType:"movie",action:"restore",hash:"bad"}])assert.equal((await f.post(body)).status,400);
 await f.post({tvdbId:1,mediaType:"series",season:1,episode:2,action:"restore",hash:hash(1),scope:"forged",serverId:"forged"});
 assert.deepEqual(f.state.calls[0],[undefined,scope,"item_series_tvdb_1_s1_e2",hash(1)]);
 f.state.user=null;assert.equal((await f.post({tvdbId:1,mediaType:"movie",action:"reset"})).status,401);assert.equal((await f.get("tvdbId=1&mediaType=movie")).status,401);
 f.state.user={id:"user"};f.state.scope=null;assert.equal((await f.get("tvdbId=1&mediaType=movie")).status,409);
 f.state.scope=scope;f.state.fail=true;assert.equal((await f.get("tvdbId=1&mediaType=movie")).status,503);
});

test("household rejected listing spans items in one account scope and item keys round-trip",async()=>{
 const root=await mkdtemp(join(tmpdir(),"novi-rejected-")), db=createLocalD1(join(root,"state.sqlite"));
 const previous=process.env.NOVI_SOURCE_STORE;process.env.NOVI_SOURCE_STORE="local";
 try {
  await saveVersions(db,scope,item,[{hash:hash(3),candidate:{title:"Good"}}],hash(1));
  await saveVersions(db,scope,"item_series_tvdb_5_s1_e2",[],hash(2));
  await saveVersions(db,"c".repeat(64),item,[],hash(4));
  assert.deepEqual((await readRejectedVersions(db,scope)).map(row=>[row.item,row.hash]).sort(),[[item,hash(1)],["item_series_tvdb_5_s1_e2",hash(2)]]);
 }finally{await db.close();await rm(root,{recursive:true,force:true});if(previous===undefined)delete process.env.NOVI_SOURCE_STORE;else process.env.NOVI_SOURCE_STORE=previous;}
 assert.deepEqual(parseVersionItemKey(versionItemKey({tvdbId:5,mediaType:"series",season:0,episode:3})),{tvdbId:5,mediaType:"series",season:0,episode:3});
 assert.deepEqual(parseVersionItemKey("item_movie_tvdb_9"),{tvdbId:9,mediaType:"movie"});
 assert.equal(parseVersionItemKey("item_series_tvdb_9"),null);
});

test("Settings rejected-version route is admin-only, groups by item and names titles from TVDB",async()=>{
 const state={user:{id:"admin",role:"admin"},rows:[
  {item:"item_series_tvdb_5_s1_e2",hash:hash(1),candidate:{fileName:"Show.S01E02.mkv",sourceUrl:"secret"},rejected:true,updatedAt:"2026-11-10T00:00:00Z"},
  {item:"item_series_tvdb_5_s1_e2",hash:hash(2),candidate:{},rejected:true,updatedAt:"2026-11-09T00:00:00Z"},
  {item:"item_movie_tvdb_7",hash:hash(3),candidate:{title:"Movie.2020"},rejected:true,updatedAt:"2026-11-08T00:00:00Z"},
  {item:"garbage",hash:hash(4),candidate:{},rejected:true,updatedAt:"2026-11-08T00:00:00Z"}]};
 class TvdbClient{async getTitle(mediaType,id){if(id===7)throw new Error("offline");return{name:"Show",seasons:[{seasonNumber:1,episodes:[{episodeNumber:2,name:"Second"}]}]};}}
 const deps={"@/modules/accounts/supabase-server":{getNoviUser:async()=>state.user},"@/modules/accounts/roles":{isAdmin:user=>user?.role==="admin"},"@/modules/runtime":{getRuntimeBindings:()=>({})},"@/modules/tvdb/client":{TvdbClient},
  "@/modules/acquisition/version-store":{parseVersionItemKey,VersionStorageError,versionAccountScope:async()=>scope,readRejectedVersions:async()=>state.rows}};
 const context={exports:{},Response,Promise,Map,require:name=>name === "@/modules/http/problem" ? httpProblem : deps[name]};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/acquisition/versions/rejected/route.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 const response=await context.exports.GET();assert.equal(response.status,200);const body=await response.json();
 assert.doesNotMatch(JSON.stringify(body),/secret|sourceUrl/);
 assert.deepEqual(body.items.map(row=>[row.title,row.episodeName,row.versions.map(v=>v.label)]),[["Show","Second",["Show.S01E02.mkv",`Version ${hash(2).slice(0,12)}`]],["TVDB 7",null,["Movie.2020"]]]);
 state.user={id:"viewer",role:"member"};assert.equal((await context.exports.GET()).status,403);
});

function settingsFixture(){
 const slots=[],effectSlots=[],pendingEffects=[],calls=[];let cursor=0,fail=false;
 let items=[{item:"item_movie_tvdb_1",tvdbId:1,mediaType:"movie",season:null,episode:null,title:"Movie",episodeName:null,versions:[{hash:hash(1),label:"Movie.1080p.mp4",rejectedAt:"2026-10-20T20:00:00Z"},{hash:hash(2),label:"Movie.720p.mp4",rejectedAt:"2026-10-19T20:00:00Z"}]},
  {item:"item_series_tvdb_2_s1_e3",tvdbId:2,mediaType:"series",season:1,episode:3,title:"Show",episodeName:"Third",versions:[{hash:hash(3),label:"Show.S01E03.mkv",rejectedAt:"2026-10-18T20:00:00Z"}]}];
 const state=initial=>{const id=cursor++;if(!(id in slots))slots[id]=typeof initial==="function"?initial():initial;return[slots[id],value=>{slots[id]=typeof value==="function"?value(slots[id]):value;}];};
 const deps={react:{useState:state,useRef:initial=>state(()=>({current:initial}))[0],useEffect:(fn,values)=>{const id=cursor++;const old=effectSlots[id];if(!old||values.some((value,index)=>value!==old.values[index])){old?.cleanup?.();effectSlots[id]={values};pendingEffects.push(()=>{effectSlots[id].cleanup=fn();});}}},"react/jsx-runtime":{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:"fragment"},"./playback-version-settings.module.css":{default:new Proxy({},{get:(_,name)=>name})}};
 const environment={exports:{},AbortController,Date,queueMicrotask,require:name=>name === "@/modules/http/problem" ? httpProblem : deps[name],fetch:async(url,init={})=>{calls.push({url,init});if(fail)return Response.json({detail:"Temporary failure"},{status:503});
  if(init.method==="POST"){const body=JSON.parse(init.body);const key=body.mediaType==="movie"?`item_movie_tvdb_${body.tvdbId}`:`item_series_tvdb_${body.tvdbId}_s${body.season}_e${body.episode}`;const row=items.find(entry=>entry.item===key);row.versions=body.action==="reset"?[]:row.versions.filter(v=>v.hash!==body.hash);return Response.json({count:row.versions.length,versions:row.versions});}
  return Response.json({items:structuredClone(items)});}};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/playback-version-settings.tsx",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,environment);
 const render=()=>{cursor=0;const tree=environment.exports.PlaybackVersionSettings({configured:true});while(pendingEffects.length)pendingEffects.shift()();return tree;};
 const findAll=predicate=>{const matches=[];function walk(node){if(!node||typeof node!=="object")return;if(Array.isArray(node))return node.forEach(walk);if(predicate(node))matches.push(node);walk(node.props?.children);}walk(render());return matches;};
 const text=()=>{const out=[];function walk(node){if(node==null||node===false)return;if(typeof node!=="object")return void out.push(String(node));if(Array.isArray(node))return node.forEach(walk);walk(node.props?.children);}walk(render());return out.join("");};
 render();return{render,findAll,text,calls,fail:value=>{fail=value;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const restoreButtons=f=>f.findAll(node=>node.type==="button"&&node.props.children==="Restore");
test("Settings maintenance lists every rejected item, restores per version and resets per item",async()=>{
 const f=settingsFixture();await settle();
 assert.match(f.calls[0].url,/versions\/rejected$/);
 assert.equal(restoreButtons(f).length,3);assert.match(f.text(),/Show · S1 E3 · Third/);
 f.fail(true);await restoreButtons(f)[0].props.onClick();await settle();
 assert.equal(restoreButtons(f).length,3);assert.match(f.text(),/Temporary failure/);
 f.fail(false);await restoreButtons(f).at(-1).props.onClick();await settle();
 assert.equal(restoreButtons(f).length,2,"episode item disappears once empty");
 assert.deepEqual(JSON.parse(f.calls.at(-1).init.body),{tvdbId:2,mediaType:"series",season:1,episode:3,action:"restore",hash:hash(3)});
 await f.findAll(node=>node.type==="button"&&Array.isArray(node.props.children)&&node.props.children[0]==="Reset all (")[0].props.onClick();await settle();
 assert.equal(restoreButtons(f).length,0);assert.match(f.text(),/No rejected versions/);
 assert.deepEqual(JSON.parse(f.calls.at(-1).init.body),{tvdbId:1,mediaType:"movie",action:"reset"});
});
