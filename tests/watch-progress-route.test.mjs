import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as progress from "../modules/acquisition/watch-progress.ts";
import { createWatchTrace } from "../modules/acquisition/watch-trace.ts";
import * as httpProblem from "../modules/http/problem.ts";

function fixture() {
  let actor = { id: "viewer" }, denied = false;
  const calls = [], traces = [], exports = {};
  class ProviderError extends Error { status = 503; code = "provider_failed"; }
  const dependencies = {
    "@/modules/deployment/profile": { deploymentMode: () => "cloud" },
    "@/modules/profiles/streaming-profile": { normalizeStreamingProfile: value => value },
    "@/modules/playback/settings": { loadPlaybackSettings: async () => ({ maximumBitRate: 1e7 }) },
    "@/modules/torbox/playback-settings": { loadTorBoxPlaybackSettings: async () => ({ directStreamingEnabled: true }) },
    "@/modules/acquisition/hdr-verification": { verifyWatchDynamicRange: async result => { calls.push("verify"); return result; } },
    "@/modules/devices/registration": { getDevice: async (_db, owner) => {
      assert.equal(owner, "viewer");
      return denied ? null : { platform: "browser", profile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }], maxStreamingBitRate: 1e7 } };
    } },
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/library/client": { LocalLibraryError: ProviderError },
    "@/modules/acquisition/service": { AcquisitionError: class extends ProviderError { constructor(message, status, code) { super(message); this.status = status; this.code = code; } },
      startWatch: async (input, report) => {
        calls.push("acquire"); assert.equal(input.userId, "viewer"); assert.equal(input.directOnly, true);
        report?.("account");
        return { state: "ready", streamHref: "/watch/1/0", detail: "Ready" };
      },
    },
    "@/modules/indexers/client": { IndexerClientError: ProviderError },
    "@/modules/torbox/client": { TorBoxClientError: ProviderError },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => actor },
    "@/modules/accounts/supabase-config": { getSupabaseAuthConfiguration: () => ({ configured: true }) },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async () => ({}), StreamingProfileError: ProviderError },
    "@/modules/acquisition/transient-errors": { acquisitionTransientFailure: () => null },
    "@/modules/acquisition/watch-progress": progress,
    "@/modules/acquisition/watch-trace": { createWatchTrace: (input, options) => createWatchTrace(input, { ...options, write: async record => { traces.push(record); } }) },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/acquisition/watch/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, Response, crypto, Date, console: { info: message => traces.push(JSON.parse(message)) }, require: name => { if (name === "@/modules/http/problem") return httpProblem; assert.ok(dependencies[name], name); return dependencies[name]; },
  });
  return { calls, traces, deny() { denied = true; }, signedOut() { actor = null; }, request: (accept = progress.WATCH_PROGRESS_TYPE, detail = {}) => exports.POST(new Request("https://novi.test/api/v1/acquisition/watch", { method: "POST", headers: { accept }, body: JSON.stringify({ tvdbId: 1, title: "Example", mediaType: "movie", phase: "acquire", directOnly: true, deviceId: `device_${"a".repeat(32)}`, userId: "forged", ...detail }) })) };
}

test("streamed acquisition preserves device/account checks, verifies the result and traces safe correlated stages", async () => {
  const f = fixture(), response = await f.request(), messages = [];
  assert.equal(response.headers.get("content-type"), progress.WATCH_PROGRESS_TYPE);
  const result = await progress.readWatchProgress(response, message => messages.push(message));
  assert.equal((await result.json()).streamHref, "/watch/1/0");
  assert.deepEqual(f.calls, ["acquire", "verify"]);
  assert.deepEqual(messages, [progress.WATCH_STAGE_MESSAGES.account]);
  assert.equal(f.traces.length, 1);
  assert.equal(f.traces[0].detail.attemptId, response.headers.get("x-novi-request-id"));
  assert.deepEqual(f.traces[0].detail.stages.map(row => row.stage), ["account"]);
  assert.equal(f.traces[0].userId, "viewer");
  assert.equal(f.traces[0].detail.reusedAccountCopy, true);
  const denied = fixture(); denied.deny();
  assert.equal((await denied.request()).status, 403);
  assert.deepEqual(denied.calls, []);
  const signedOut = fixture(); signedOut.signedOut();
  assert.equal((await signedOut.request()).status, 403);
  assert.deepEqual(signedOut.calls, []);
});

test("clients requesting JSON retain the original response contract", async () => {
  const f = fixture(), response = await f.request("application/json");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).state, "ready");
  assert.deepEqual(f.calls, ["acquire", "verify"]);
  assert.equal(f.traces.length, 1);
  assert.equal(f.traces[0].detail.indexersContacted, false);
});

test("acquisition trace records only recognized retry reasons and numeric job IDs", async () => {
  const f = fixture();
  await f.request("application/json", { retryReason: "missing-job", previousJobId: "25" });
  await f.request("application/json", { retryReason: "direct-recovery", previousJobId: "private-provider-value" });
  await f.request("application/json", { retryReason: "private-provider-message", previousJobId: "25" });
  assert.deepEqual(f.traces.map(row => [row.detail.retryReason, row.detail.previousJobId]), [
    ["missing-job", 25], ["direct-recovery", null], [undefined, undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(f.traces), /private-provider/);
});
