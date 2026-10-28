import assert from "node:assert/strict";
import test from "node:test";
import { WATCH_PROGRESS_TYPE, WATCH_STAGE_MESSAGES, watchProgressResponse, readWatchProgress } from "../modules/acquisition/watch-progress.ts";
import { fetchWithTorBoxRetry } from "../app/torbox-retry.ts";

const ready = { state: "ready", streamHref: "/watch/1/0", detail: "Ready" };
const failure = () => Response.json({ detail: "Could not prepare playback." }, { status: 502 });

test("progress is readable while acquisition is still running, and repeated stage notifications coalesce", async () => {
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const trace = [];
  const response = watchProgressResponse(async report => { report("account"); report("account"); await gate; return ready; }, failure, stage => trace.push(stage));
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.deepEqual(JSON.parse(new TextDecoder().decode(first.value)), { type: "stage", stage: "account" });
  assert.deepEqual(trace, ["account"]);
  finish();
  assert.equal(JSON.parse(new TextDecoder().decode((await reader.read()).value)).result.streamHref, "/watch/1/0");
  assert.equal((await reader.read()).done, true);
  assert.deepEqual(trace, ["account", "finished"]);
});

test("streamed stages and UTF-8 split across arbitrary chunks yield the original watch result", async () => {
  const encoded = new TextEncoder().encode(`${JSON.stringify({ type: "stage", stage: "cache" })}\n${JSON.stringify({ type: "result", result: { ...ready, detail: "Pokémon is ready…" } })}\n`);
  const response = new Response(new ReadableStream({ start(controller) { for (let i = 0; i < encoded.length; i += 3) controller.enqueue(encoded.slice(i, i + 3)); controller.close(); } }), { headers: { "content-type": WATCH_PROGRESS_TYPE } });
  const messages = [];
  const result = await readWatchProgress(response, message => messages.push(message));
  assert.deepEqual(messages, [WATCH_STAGE_MESSAGES.cache]);
  assert.equal((await result.json()).detail, "Pokémon is ready…");
});

test("streamed temporary link errors preserve the existing bounded retry policy", async () => {
  let attempts = 0; const waits = [];
  const response = await fetchWithTorBoxRetry("/watch", { method: "POST" }, () => {}, {
    fetcher: async () => readWatchProgress(watchProgressResponse(async () => { if (++attempts === 1) throw Error("temporary"); return ready; }, () => Response.json({ type: "https://novi.local/problems/torbox_stream_temporarily_unavailable", detail: "Try again.", retryAfterSeconds: 2 }, { status: 503, headers: { "retry-after": "2" } })), () => {}),
    wait: async delay => { waits.push(delay); },
  });
  assert.equal((await response.json()).state, "ready");
  assert.equal(attempts, 2); assert.deepEqual(waits, [2000]);
});

test("plain JSON responses and structured failures remain compatible", async () => {
  const json = Response.json(ready);
  assert.equal(await readWatchProgress(json, () => assert.fail()), json);
  const response = await readWatchProgress(watchProgressResponse(async () => { throw Error("secret"); }, failure), () => {});
  assert.equal(response.status, 502);
  assert.equal((await response.json()).detail, "Could not prepare playback.");
});

test("missing, malformed, unknown and oversized progress never turn into a playback success", async () => {
  for (const body of ["", '{"type":"stage","stage":"account"}\n', '{"type":"stage","stage":"invented"}\n', '{"type":"result","result":{"state":"bogus"}}\n', 'not json\n', " ".repeat(65537)]) {
    await assert.rejects(readWatchProgress(new Response(body, { headers: { "content-type": WATCH_PROGRESS_TYPE } }), () => {}));
  }
});

test("cancelling a progress stream prevents later stages from submitting a new torrent", async () => {
  let finish; let submitted = 0;
  const gate = new Promise(resolve => { finish = resolve; });
  const response = watchProgressResponse(async report => { report("account"); await gate; report("prepare"); submitted++; return ready; }, failure);
  const reader = response.body.getReader(); await reader.read(); await reader.cancel(); finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(submitted, 0);
});
