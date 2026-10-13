import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

test('offline modules use a shared native script load and retry after network failure', async()=>{
 const scripts=[]; const window={};
 const document={createElement:()=>({remove(){this.removed=true;}}),head:{appendChild:script=>scripts.push(script)}};
 const source=readFileSync(new URL('../app/offline-modules.ts',import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const context={exports:{},window,document};vm.runInNewContext(code,context);
 const load=context.exports.loadOfflineModules;
 const first=load();assert.equal(first,load());assert.equal(scripts.length,1);
 assert.equal(scripts[0].type,'module');assert.equal(scripts[0].src,'/offline-app.js');
 scripts[0].onerror();await assert.rejects(first,/could not load/);assert.ok(scripts[0].removed);
 const second=load();assert.equal(scripts.length,2);
 const modules={core:{},syncOfflineProgress:async()=>({})};window.noviOfflineModules=modules;
 scripts[1].onload();assert.equal(await second,modules);assert.equal(await load(),modules);assert.equal(scripts.length,2);
});
