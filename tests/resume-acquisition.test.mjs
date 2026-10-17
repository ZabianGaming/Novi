import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function fixture(saved = "/watch/25/2?resumeSource=1") {
  const calls=[];
  const dependencies={
    "./resume-source":{previousPlaybackSource:async()=>{calls.push("saved");if(saved instanceof Error)throw saved;return saved;}},
    "./torbox-retry":{fetchWithTorBoxRetry:async(_url,init)=>{calls.push(JSON.parse(init.body).phase);return Response.json({state:"ready",streamHref:"/watch/99/0"});}},
    "./client-device":{clientDeviceId:()=>"phone",measuredWebDevice:()=>({id:"phone"})},
    "@/modules/accounts/client":{getActiveAccount:()=>({id:"viewer"})},
  };
  const context={exports:{},Response,URLSearchParams,setTimeout,clearTimeout,fetch:async()=>{calls.push("register");return Response.json({});},require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/acquisition-client.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  return {calls,play:options=>context.exports.acquireWatch({tvdbId:10,mediaType:"movie",name:"Example",year:"2020"},{kind:"title"},()=>{},undefined,options)};
}

test("Resume checks the saved file before any general acquisition",async()=>{
  const f=fixture();assert.match(await f.play(),/^\/watch\/25\/2/);assert.deepEqual(f.calls,["register","saved"]);
});
test("only missing history/source permits normal selection; an outage does not",async()=>{
  const missing=fixture(null);assert.equal(await missing.play(),"/watch/99/0");assert.deepEqual(missing.calls,["register","saved","local"]);
  const failed=fixture(new Error("Provider unavailable"));await assert.rejects(failed.play(),/Provider unavailable/);assert.deepEqual(failed.calls,["register","saved"]);
});
test("start-over, downloads and explicit replacement selection bypass saved-source preference",async()=>{
  for(const options of [{resume:false},{preferSdr:true},{excludedSources:["/watch/25/2"]}]){const f=fixture();assert.equal(await f.play(options),"/watch/99/0");assert.deepEqual(f.calls,["register","local"]);}
});
