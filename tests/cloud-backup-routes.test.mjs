import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {test} from 'node:test';
import {BackupError} from '../modules/backups/service.ts';
import {BackupStorageError,backupStorageResponse} from '../modules/backups/cloud-store.ts';
import * as httpProblem from "../modules/http/problem.ts";

function fixture(path){
 const state={user:null,admin:false,error:null,calls:[],cloud:true};
 const dependencies={
  '@/modules/accounts/supabase-server':{getNoviUser:async()=>state.user},
  '@/modules/accounts/roles':{isAdmin:()=>state.admin},
  '@/modules/runtime':{getRuntimeBindings:()=>({})},
  '@/modules/backups/cloud-store':{backupStorageResponse,cloudBackupsEnabled:()=>state.cloud},
  '@/modules/backups/service':{BackupError,BackupService:class{
   async op(name){state.calls.push(name);if(state.error)throw state.error;return name==='list'?[]:name==='download'?{payloadJson:'{}',verified:true}:{id:'proof',state:'verified'};}
   list(){return this.op('list');}create(){return this.op('create');}download(){return this.op('download');}verify(){return this.op('verify');}
  }},
 };
 const context={exports:{},Response,Request,URL,require(name){ if (name === "@/modules/http/problem") return httpProblem;assert.ok(name in dependencies,`Unexpected dependency ${name}`);return dependencies[name];}};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../app/api/v1/admin/backups/${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return {state,invoke:method=>context.exports[method](new Request('https://novi.test/api/v1/admin/backups',{method}),{params:Promise.resolve({id:`backup_${'a'.repeat(32)}`})})};
}
test('backup metadata and payload APIs retain administrator checks and private responses',async()=>{
 for(const [path,method] of [['route.ts','GET'],['route.ts','POST'],['[id]/route.ts','GET'],['[id]/verify/route.ts','POST']]){
  const f=fixture(path);assert.equal((await f.invoke(method)).status,401);f.state.user={id:'viewer'};assert.equal((await f.invoke(method)).status,403);assert.equal(f.state.calls.length,0);
  f.state.admin=true;const response=await f.invoke(method);assert.equal(response.status,method==='POST'&&path==='route.ts'?201:200);assert.match(response.headers.get('cache-control'),/private.*no-store/);
 }
});
test('backup metadata outages are sanitized 503 responses and missing local contents are conflicts',async()=>{
 for(const [path,method] of [['route.ts','GET'],['route.ts','POST'],['[id]/route.ts','GET'],['[id]/verify/route.ts','POST']]){
  const f=fixture(path);f.state.user={id:'owner'};f.state.admin=true;const error=new BackupStorageError();error.message='token=private https://private.test';f.state.error=error;
  const response=await f.invoke(method);assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/token=|private\.test/);
  f.state.error=new BackupError('backup_payload_unavailable','Use the creating worker.');assert.equal((await f.invoke(method)).status,409);
 }
});
