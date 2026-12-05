import assert from "node:assert/strict";
import test from "node:test";
import { createWatchTrace } from "../modules/acquisition/watch-trace.ts";
import { SupabaseActivityRepository } from "../modules/observability/activity-repository.ts";
import { supabaseFixture } from "./fixtures/supabase.mjs";

const input = { tvdbId: 76703, mediaType: "series", season: 5, episode: 12, userId: "viewer", deviceId: "device_one" };
const ready = { state: "ready", streamHref: "/watch/25/2?token=must-not-store&name=private", detail: "secret-provider-message" };

test("durable summaries record the account fast path and only allowlisted source identifiers", async () => {
  const records = [], trace = createWatchTrace({ ...input, secret: "must-not-store" }, { write: async record => { records.push(record); } });
  trace.report("account"); trace.report("account");
  assert.equal(await trace.finish(ready), true);
  assert.equal(await trace.finish(ready), false);
  assert.equal(records.length, 1);
  const record = records[0];
  assert.equal(record.category, "playback-acquisition");
  assert.equal(record.id, trace.id); assert.equal(record.detail.attemptId, trace.id);
  assert.equal(record.userId, "viewer"); assert.equal(record.itemId, "item_series_tvdb_76703_s5_e12");
  assert.equal(record.detail.reusedAccountCopy, true); assert.equal(record.detail.indexersContacted, false);
  assert.equal(record.detail.torrentId, 25); assert.equal(record.detail.fileId, 2);
  assert.deepEqual(record.detail.stages.map(row => row.stage), ["account"]);
  assert.ok(record.detail.stages.every(row => row.elapsedMs >= 0));
  assert.doesNotMatch(JSON.stringify(record), /must-not-store|secret-provider-message|streamHref|token=/);
});

test("discovery, cache checking, preparation and failures retain their ordered history", async () => {
  const records = [], trace = createWatchTrace(input, { write: async record => { records.push(record); } });
  for (const stage of ["account", "releases", "indexers", "indexers", "cache", "prepare"]) trace.report(stage);
  await trace.finish({ state: "preparing", jobId: "99", detail: "Preparing" });
  const detail = records[0].detail;
  assert.equal(detail.indexersContacted, true); assert.equal(detail.discoveryQueries, 2);
  assert.equal(detail.cacheChecks, 1); assert.equal(detail.preparingRelease, true);
  assert.equal(detail.reusedAccountCopy, false); assert.equal(detail.jobId, 99);
  assert.deepEqual(detail.stages.map(row => row.stage), ["account", "releases", "indexers", "cache", "prepare"]);
  const failed = createWatchTrace(input, { write: async record => { records.push(record); } });
  failed.report("account"); await failed.finish(undefined, "failed");
  assert.equal(records[1].eventType, "playback.acquisition.failed");
  assert.equal(records[1].detail.outcome, "failed");
});

test("resume bypasses are explicitly recorded rather than inferred as account discovery", async () => {
  let record;
  const trace = createWatchTrace(input, { mode: "resume", write: async value => { record = value; } });
  await trace.finish(ready);
  assert.equal(record.detail.mode, "resume"); assert.equal(record.detail.reusedAccountCopy, false);
  assert.equal(record.detail.indexersContacted, false); assert.equal(record.detail.selectedProvider, "torbox");
});

test("diagnostic failures and stalled storage return without preventing playback", async () => {
  const failed = createWatchTrace(input, { write: async () => { throw Error("private credential"); } });
  assert.equal(await failed.finish(ready), false);
  const stalled = createWatchTrace(input, { write: () => new Promise(() => {}), timeoutMs: 5 });
  assert.equal(await stalled.finish(ready), false);
});

test("stage histories are bounded and cancellation produces a single safe summary", async () => {
  let record;
  const trace = createWatchTrace(input, { write: async value => { record = value; } });
  for (let i = 0; i < 100; i++) trace.report(i % 2 ? "cache" : "indexers");
  await trace.finish(undefined, "cancelled");
  assert.equal(record.detail.stages.length, 32); assert.equal(record.detail.indexersContacted, true);
  assert.equal(record.detail.outcome, "cancelled");
});

test("summaries remain queryable in the activity repository after the trace has finished", async () => {
  const supabase = await supabaseFixture(); const restore = await supabase.useAsTestAccount();
  try {
    const trace = createWatchTrace({ ...input, userId: "00000000-0000-4000-8000-000000000001" }, {});
    trace.report("account"); assert.equal(await trace.finish(ready), true);
    const rows = await new SupabaseActivityRepository().list({ category: "playback-acquisition" });
    assert.equal(rows.length, 1); assert.equal(rows[0].id, trace.id);
    assert.equal(rows[0].detail.reusedAccountCopy, true);
  } finally { restore(); await supabase.close(); }
});
