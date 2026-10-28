import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import vm from "node:vm";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { createLocalD1 } from "../services/local-d1.mjs";
import { readVersions, saveVersions, restoreVersions, versionItemKey, VersionStorageError } from "../modules/acquisition/version-store.ts";
import { saveVersionSuccess, successfulVersions } from "../modules/acquisition/version-success.ts";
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
 const pg=new PGlite();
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
 const context={exports:{},Response,Request,URL,require:name=>deps[name]};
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

export function maintenanceFixture(series=false){
 const slots=[],effectSlots=[],pendingEffects=[],calls=[];let cursor=0,fail=false,handler=null;
 let rows=[{hash:hash(1),label:"Example.2020.1080p.BluRay.x264.AAC.mp4",rejectedAt:"2026-10-20T20:00:00Z"},{hash:hash(2),label:"Another.1080p.mp4",rejectedAt:"2026-10-19T20:00:00Z"}];
 const state=initial=>{const id=cursor++;if(!(id in slots))slots[id]=typeof initial==="function"?initial():initial;return[slots[id],value=>{slots[id]=typeof value==="function"?value(slots[id]):value;}];};
 const deps={react:{useState:state,useRef:initial=>state(()=>({current:initial}))[0],useEffect:(fn,values)=>{const id=cursor++;const old=effectSlots[id];if(!old||values.some((value,index)=>value!==old.values[index])){old?.cleanup?.();effectSlots[id]={values};pendingEffects.push(()=>{effectSlots[id].cleanup=fn();});}}},"react/jsx-runtime":{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},"./playback-version-maintenance.module.css":{default:new Proxy({},{get:(_,name)=>name})}};
 const environment={exports:{},AbortController,URLSearchParams,Date,queueMicrotask,require:name=>deps[name],fetch:async(url,init={})=>{calls.push({url,init});if(handler)return handler(url,init);if(fail)return Response.json({detail:"Temporary failure"},{status:503});if(init.method==="POST"){const body=JSON.parse(init.body);rows=body.action==="reset"?[]:rows.filter(row=>row.hash!==body.hash);}return Response.json({count:rows.length,versions:rows});}};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/playback-version-maintenance.tsx",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,environment);
 const props={title:{tvdbId:1,mediaType:series?"series":"movie"},episodes:series?[{kind:"episode",seasonNumber:1,episodeNumber:1,episodeName:"First"},{kind:"episode",seasonNumber:1,episodeNumber:2,episodeName:"Second"}]:[]};
 const render=()=>{cursor=0;const tree=environment.exports.PlaybackVersionMaintenance(props);while(pendingEffects.length)pendingEffects.shift()();return tree;};
 const findAll=predicate=>{const matches=[];function walk(node){if(!node||typeof node!=="object")return;if(Array.isArray(node))return node.forEach(walk);if(predicate(node))matches.push(node);walk(node.props?.children);}walk(render());return matches;};
 const open=()=>{const target={open:true};render().props.onToggle({target,currentTarget:target});render();};
 render();return{render,findAll,calls,open,fail:value=>{fail=value;},handler:value=>{handler=value;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test("maintenance UI loads only when expanded, supports restore/reset, and retains rows after failure",async()=>{
 const f=maintenanceFixture();assert.equal(f.calls.length,0);f.open();await settle();
 assert.equal(f.calls.length,1);assert.equal(f.findAll(node=>node.type==="button"&&node.props.children==="Restore").length,2);
 f.fail(true);await f.findAll(node=>node.type==="button"&&node.props.children==="Restore")[0].props.onClick();await settle();
 assert.equal(f.findAll(node=>node.type==="button"&&node.props.children==="Restore").length,2);
 assert.equal(f.findAll(node=>node.type==="p"&&node.props.children==="Temporary failure").length,1);
 f.fail(false);f.findAll(node=>node.type==="button"&&node.props.children==="Restore")[0].props.onClick();await settle();
 assert.equal(f.findAll(node=>node.type==="button"&&node.props.children==="Restore").length,1);
 f.findAll(node=>node.type==="button"&&node.props.className==="reset")[0].props.onClick();await settle();
 assert.equal(f.findAll(node=>node.type==="button"&&node.props.children==="Restore").length,0);
 assert.equal(JSON.parse(f.calls.at(-1).init.body).action,"reset");
});
test("late responses from another episode cannot replace the selected episode's rejection list",async()=>{
 const f=maintenanceFixture(true);let finishOld;
 f.handler(()=>new Promise(resolve=>{finishOld=resolve;}));f.open();
 f.handler(async()=>Response.json({count:0,versions:[]}));
 f.findAll(node=>node.type==="select")[0].props.onChange({target:{value:"1:2"}});f.render();await settle();
 finishOld(Response.json({count:1,versions:[{hash:hash(1),label:"Stale",rejectedAt:"2026-10-20"}]}));await settle();
 assert.equal(f.findAll(node=>node.type==="button"&&node.props.children==="Restore").length,0);
 assert.match(f.calls.at(-1).url,/episode=2/);
});
