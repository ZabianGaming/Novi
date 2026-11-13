import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { acquisitionTransientFailure } from "../modules/acquisition/transient-errors.ts";
import { QueueLeaseError } from "../modules/acquisition/cloud-queue.ts";
import { CatalogStorageError } from "../modules/media-items/cloud-catalog.ts";
import { SourceStorageError } from "../modules/media-sources/cloud-store.ts";
import { JobStorageError } from "../modules/jobs/cloud-store.ts";
import { PlaybackStorageError } from "../modules/playback/cloud-session-store.ts";
import { PolicyStorageError } from "../modules/settings/cloud-policy-store.ts";
import { ConfigurationStorageError } from "../modules/settings/server-configuration.ts";
import * as httpProblem from "../modules/http/problem.ts";

const secret = "private SDK key=secret https://signed.example.test/file?token=secret C:\\private\\media";
class DomainError extends Error { constructor() { super("Expected provider error"); this.status = 422; this.code = "provider_error"; } }
function compile(path, dependencies) {
  const context = { exports: {}, Response, URL, Date, require(name) { if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities; assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}
function fixture(path, error, stage = "operation") {
  const fail = async () => { throw error; };
  const dependencies = {
    "@/modules/acquisition/transient-errors": { acquisitionTransientFailure },
    "@/modules/acquisition/watch-progress": { WATCH_PROGRESS_TYPE: "application/x-ndjson" },
    "@/modules/acquisition/watch-trace": { createWatchTrace: () => ({ id: "attempt", report() {}, finish: async () => true }) },
    "@/modules/acquisition/prepared-search": { prepareWatchSearch: fail },
    "@/modules/tasks/readiness": { acquisitionTickReadiness: stage === "readiness" ? fail : async () => ({ needed: stage !== "idle", reconcileDue: true }), markAcquisitionReconciled() {}, needsTaskMonitoring: async () => false },
    "@/modules/acquisition/service": { AcquisitionError: DomainError, inspectLocalWatch: fail, inspectTorBoxWatch: fail, inspectWatch: fail, startWatch: fail, progressLibraryRequest: fail, runAcquisitionTick: fail },
    "@/modules/torbox/client": { TorBoxClientError: DomainError },
    "@/modules/indexers/client": { IndexerClientError: DomainError },
    "@/modules/library/client": { LocalLibraryError: DomainError },
    "@/modules/profiles/streaming-profile": { normalizeStreamingProfile: value => value },
    "@/modules/playback/settings": { loadPlaybackSettings: async () => ({}) },
    "@/modules/torbox/playback-settings": { loadTorBoxPlaybackSettings: async () => ({ directStreamingEnabled: true }) },
    "@/modules/acquisition/hdr-verification": { verifyWatchDynamicRange: async value => value },
    "@/modules/devices/registration": { getDevice: async () => null },
    "@/modules/runtime": { getRuntimeBindings: () => ({ DB: {} }) },
    "@/modules/accounts/supabase-server": { getNoviUser: stage === "authentication" ? fail : async () => ({ id: "viewer" }) },
    "@/modules/accounts/supabase-config": { getSupabaseAuthConfiguration: () => ({ configured: true }) },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async () => ({}), StreamingProfileError: class extends Error {} },
    "@/modules/audiobooks/acquisition": { AudiobookAcquisitionError: DomainError, audiobookStatus: fail, requestAudiobook: fail },
    "@/modules/audiobooks/metadata": { AudiobookMetadataError: DomainError, OpenLibraryClient: class { async book() { return { title: "Book", authors: [{ name: "Author" }] }; } } },
    "@/modules/library/config": { getLocalLibraryConfiguration: () => ({ token: "worker-token" }) },
    "@/modules/library/settings": { getLibrarySettings: stage === "layout" ? fail : async () => ({ layout: { movie: { base: "movie" }, series: { base: "series" }, audiobook: { base: "books" } } }) },
    "@/modules/jobs/runner": { runDurableTask: stage === "durable-job" ? fail : async (_db, _options, operation) => ({ executed: true, value: await operation({ heartbeat: async () => {} }) }) },
    "@/modules/jobs/cloud-store": { JobStorageError },
    "@/modules/tasks/default-executors": { createDefaultTaskExecutors: () => new Map() },
    "@/modules/tasks/scheduler": { enqueueDueTasks: stage === "scheduler" ? fail : async () => 0 },
    "@/modules/tasks/worker": { TaskWorker: class { runOnce = fail; } },
  };
  return compile(path, dependencies);
}
const endpoints = [
  ["watch GET", "../app/api/v1/acquisition/watch/route.ts", "GET", "?title=Movie"],
  ["watch POST", "../app/api/v1/acquisition/watch/route.ts", "POST", "", { tvdbId: 42, mediaType: "movie", title: "Movie", phase: "local" }],
  ["request GET", "../app/api/v1/acquisition/requests/[requestId]/route.ts", "GET", ""],
  ["audiobook GET", "../app/api/v1/audiobooks/acquisition/route.ts", "GET", "?bookId=OL1W"],
  ["audiobook POST", "../app/api/v1/audiobooks/acquisition/route.ts", "POST", "", { bookId: "OL1W" }],
  ["tick POST", "../app/api/v1/acquisition/tick/route.ts", "POST", ""],
];
async function invoke(endpoint, error, stage) {
  const [, path, method, query, input] = endpoint; const route = fixture(path, error, stage);
  const request = new Request(`https://novi.test/acquisition${query}`, { method, headers: { "content-type": "application/json", authorization: "Bearer worker-token" }, ...(input ? { body: JSON.stringify(input) } : {}) });
  return route[method](request, { params: Promise.resolve({ requestId: "11111111-1111-4111-8111-111111111111" }) });
}

test("acquisition routes return explicit retryable queue/storage failures without provider internals", async () => {
  for (const [ErrorClass, status, retryAfter] of [[QueueLeaseError, 409, 2], [CatalogStorageError, 503, 5], [SourceStorageError, 503, 5], [JobStorageError, 503, 5], [ConfigurationStorageError, 503, 5], [PlaybackStorageError, 503, 5], [PolicyStorageError, 503, 5]]) {
    for (const endpoint of endpoints) {
      const error = new ErrorClass(); error.message = secret;
      const response = await invoke(endpoint, error); const body = await response.json();
      assert.equal(response.status, status, `${endpoint[0]} ${ErrorClass.name}`);
      assert.equal(body.status, status); assert.equal(body.retryAfterSeconds, retryAfter);
      assert.equal(response.headers.get("retry-after"), String(retryAfter));
      assert.match(response.headers.get("cache-control"), /no-store/); assert.equal(response.headers.get("content-type"), "application/problem+json");
      assert.equal(body.type, `https://novi.local/problems/${error.code}`);
      assert.doesNotMatch(JSON.stringify(body), /SDK|key=|signed\.example|C:\\|private\\media/);
    }
  }
});

test("unknown errors stay safe gateway failures and cannot impersonate trusted transient errors", async () => {
  for (const endpoint of endpoints) {
    const error = Object.assign(new Error(secret), { status: 503, code: "source_storage_unavailable" });
    const response = await invoke(endpoint, error); const body = await response.json();
    assert.equal(response.status, 502, endpoint[0]); assert.equal(response.headers.has("retry-after"), false);
    assert.doesNotMatch(JSON.stringify(body), /SDK|key=|signed\.example|C:\\/);
  }
});

test("tick settings/job setup and acquisition authentication failures use the same transient boundary", async () => {
  for (const stage of ["layout", "readiness", "durable-job"]) assert.equal((await invoke(endpoints[5], new JobStorageError(secret), stage)).status, 503);
  for (const endpoint of endpoints.slice(0, 5).filter(row => row[0] !== "request GET")) {
    assert.equal((await invoke(endpoint, new SourceStorageError(), "authentication")).status, 503, endpoint[0]);
  }
});

test("internal task ticks report cloud job outages safely and consume failed single-flight promises", async () => {
  const endpoint = ["internal task POST", "../app/api/v1/internal/tasks/tick/route.ts", "POST", ""];
  for (const stage of ["scheduler", "worker"]) {
    const response = await invoke(endpoint, new JobStorageError(secret), stage); const body = await response.json();
    assert.equal(response.status, 503); assert.equal(response.headers.get("retry-after"), "5");
    assert.equal(body.type, "https://novi.local/problems/task_storage_unavailable"); assert.doesNotMatch(JSON.stringify(body), /SDK|key=|signed\.example|C:\\/);
  }
  const response = await invoke(endpoint, new Error(secret), "scheduler");
  assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /SDK|key=|signed\.example|C:\\/);
});
