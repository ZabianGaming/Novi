import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as browserTimers from "../app/browser-timers.ts";
import * as progress from "../modules/acquisition/watch-progress.ts";

function fixture(saved = "/watch/25/2?resumeSource=1", prepare = false, responses = []) {
  const calls=[], requests=[];
  const dependencies={
    "../modules/acquisition/watch-progress.ts":progress,
    "./resume-source":{previousPlaybackSource:async()=>{calls.push("saved");if(saved instanceof Error)throw saved;return saved;}},
    "./torbox-retry":{fetchWithTorBoxRetry:async(url,init)=>{requests.push({url,init});calls.push(init.body ? JSON.parse(init.body).phase : "poll");return Response.json(responses.shift() ?? (prepare && init.body ? {state:"preparing",jobId:"99"} : {state:"ready",streamHref:"/watch/99/0"}));}},
    "./browser-timers.ts":{...browserTimers,abortableDelay:async (_ms,signal)=>signal?.throwIfAborted()},
    "./client-device":{clientDeviceId:()=>"phone",measuredWebDeviceForPlayback:()=>({id:"phone"})},
    "@/modules/accounts/client":{getActiveAccount:()=>({id:"viewer"})},
  };
  const context={exports:{},Response,URLSearchParams,setTimeout:prepare ? callback=>setTimeout(callback,0) : setTimeout,clearTimeout,fetch:async()=>{calls.push("register");return Response.json({});},require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/acquisition-client.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  return {calls,requests,play:options=>context.exports.acquireWatch({tvdbId:10,mediaType:"movie",name:"Example",year:"2020"},{kind:"title"},()=>{},undefined,options)};
}

test("Resume checks the saved file before any general acquisition",async()=>{
  const f=fixture(), registered=[];
  assert.match(await f.play({onDeviceRegistered: id => registered.push(id)}),/^\/watch\/25\/2/);
  assert.deepEqual(f.calls,["register","saved"]);
  assert.deepEqual(registered,["phone"]);
});
test("only missing history/source permits normal selection; an outage does not",async()=>{
  const missing=fixture(null);assert.equal(await missing.play(),"/watch/99/0");assert.deepEqual(missing.calls,["register","saved","acquire"]);
  const failed=fixture(new Error("Provider unavailable"));await assert.rejects(failed.play(),/Provider unavailable/);assert.deepEqual(failed.calls,["register","saved"]);
});
test("start-over, downloads and explicit replacement selection bypass saved-source preference",async()=>{
  for(const options of [{resume:false},{preferSdr:true},{excludedSources:["/watch/25/2"]}]){const f=fixture();assert.equal(await f.play(options),"/watch/99/0");assert.deepEqual(f.calls,["register","acquire"]);}
});


test("direct selection checks saved history first, and new selection skips local media",async()=>{
  const saved=fixture(); await saved.play({directOnly:true,preferCompatible:true}); assert.deepEqual(saved.calls,["register","saved"]);
  const missing=fixture(null); assert.equal(await missing.play({directOnly:true,preferCompatible:true}),"/watch/99/0"); assert.deepEqual(missing.calls,["register","saved","acquire"]);
  const restart=fixture(); await restart.play({resume:false,directOnly:true,preferCompatible:true}); assert.deepEqual(restart.calls,["register","acquire"]);
});


test("preparing direct selections retain delivery policy and exclusions while polling",async()=>{
  const f=fixture(null,true);
  assert.equal(await f.play({resume:false,directOnly:true,preferCompatible:true,excludedSources:["/watch/25/2"]}),"/watch/99/0");
  assert.deepEqual(f.calls,["register","acquire","poll"]);
  const body=JSON.parse(f.requests[0].init.body);assert.equal(body.directOnly,true);assert.equal(body.preferCompatible,true);
  const query=new URL(f.requests[1].url,"https://novi.test").searchParams;
  assert.equal(query.get("directOnly"),"1");assert.equal(query.get("preferCompatible"),"1");assert.deepEqual(JSON.parse(query.get("excludedSources")),["/watch/25/2"]);
});

test("reacquisition reports whether the prior file was incompatible or its job went missing", async () => {
  const rejected = fixture(null, false, [{ state: "incompatible", jobId: "25", rejectedSource: "/watch/25/2" }]);
  const missing = fixture(null, false, [{ state: "preparing", jobId: "25" }, ...Array.from({ length: 3 }, () => ({ state: "missing" }))]);
  for (const [f, reason] of [[rejected, "incompatible-file"], [missing, "missing-job"]]) {
    assert.equal(await f.play({ directOnly: true }), "/watch/99/0");
    const [initial, retry] = f.requests.filter(request => request.init.body).map(request => JSON.parse(request.init.body));
    assert.equal(initial.retryReason, undefined);
    assert.equal(retry.retryReason, reason);
    assert.equal(retry.previousJobId, "25");
  }
});
