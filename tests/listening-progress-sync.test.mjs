import assert from 'node:assert/strict';import test from 'node:test';import vm from 'node:vm';import {readFileSync} from 'node:fs';import ts from 'typescript';
test('listening progress queues failed writes for the original owner and preserves concurrent saves',async()=>{
 const values=new Map();const storage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 let actor='alice',fail=true,writeDuring=false;let fences=[];const bodies=[];
 const context={exports:{},localStorage:storage,crypto,fetch:async(url,options)=>{if(url.endsWith('/auth/session'))return Response.json({user:{id:actor}});if(!options?.method)return Response.json({userId:actor,items:[],resumeStates:fences});const body=JSON.parse(options.body);bodies.push(body);if(writeDuring){writeDuring=false;await context.exports.saveListeningProgress('alice',{...item,updatedAt:'2026-10-13T13:00:00Z',positionSeconds:80});}return fail?new Response(null,{status:503}):Response.json({resumeStates:fences})}};
 const resumeContext={exports:{},localStorage:storage};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../public/resume-core.js',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,resumeContext);context.require=()=>resumeContext.exports;
 const code=ts.transpileModule(readFileSync(new URL('../app/listening-progress.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(code,context);const lib=context.exports;
 const item={bookId:'OL123W',title:'Book',author:'Author',coverUrl:null,assetId:'local-only',chapterIndex:2,positionSeconds:40,totalPositionSeconds:240,durationSeconds:1000,playbackRate:1.5,completed:false,updatedAt:'2026-10-13T12:00:00Z'};
 assert.equal(await lib.saveListeningProgress('alice',item),false);assert.equal(bodies[0].expectedUserId,'alice');assert.equal(bodies[0].assetId,null);
 actor='bob';await lib.syncListeningProgress();assert.equal(bodies.length,1);assert.equal((await lib.loadListeningProgress(item.bookId)).item,null);
 actor='alice';assert.equal((await lib.loadListeningProgress(item.bookId)).item.positionSeconds,40);
 writeDuring=true;assert.equal(await lib.syncListeningProgress(),false);assert.equal((await lib.loadListeningProgress(item.bookId)).item.positionSeconds,80);
 fail=false;assert.equal(await lib.syncListeningProgress(),true);assert.equal([...values.keys()].filter(k=>k.includes('outbox')).length,0);assert.equal(bodies.at(-1).updatedAt,'2026-10-13T13:00:00Z');
 fences=[{key:'book:OL123W',generation:1}];assert.equal((await lib.loadListeningProgress(item.bookId)).item,null);assert.equal(await lib.saveListeningProgress('alice',item),false);
 fences=[{key:'book:OL123W',generation:2}];assert.equal(await lib.saveListeningProgress('alice',{...item,resumeGeneration:1}),true);assert.equal(JSON.parse(values.get('novi:listening-cache:v1:alice:OL123W')||'null'),null);
});
