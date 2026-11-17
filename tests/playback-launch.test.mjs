import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlaybackPreparation, prepareLaunchedPlayback } from "../app/watch/playback-start.ts";
import { parsePlaybackTarget, standaloneCloseAction } from "../app/watch/playback-target.ts";

test("resolving a watch target keeps preparation active until its device session is ready", async () => {
  const controller = new AbortController();
  const session = createPlaybackPreparation(controller.signal);
  const calls = [];
  const launch = (async () => {
    await prepareLaunchedPlayback(() => calls.push("prime"), async () => "/watch/1/2", async () => ({ canonicalItemId: "movie" }), controller.signal);
    calls.push("prepare-session");
    if (await session.ready) calls.push("open-player");
  })();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["prime", "prepare-session"]);
  session.finish();
  await launch;
  assert.deepEqual(calls, ["prime", "prepare-session", "open-player"]);
});

test("cancelling session preparation unblocks the launch and ignores a late delivery", async () => {
  const controller = new AbortController();
  const session = createPlaybackPreparation(controller.signal);
  controller.abort();
  assert.equal(await session.ready, false);
  session.finish();
  assert.equal(await session.ready, false);
});

test("an already-cancelled launch cannot open its player", async () => {
  const session = createPlaybackPreparation(AbortSignal.abort());
  session.finish();
  assert.equal(await session.ready, false);
});

test("original gesture primes the retained video before asynchronous acquisition", async () => {
  const calls = []; let finish;
  const acquisition = new Promise((resolve) => { finish = resolve; });
  const prepared = prepareLaunchedPlayback(() => calls.push("prime"), () => { calls.push("acquire"); return acquisition; }, async (href) => { calls.push(href); return { source: "hls" }; }, new AbortController().signal);
  assert.deepEqual(calls, ["prime", "acquire"]);
  finish("/watch/1/2");
  assert.deepEqual(await prepared, { href: "/watch/1/2", delivery: { source: "hls" } });
  assert.deepEqual(calls, ["prime", "acquire", "/watch/1/2"]);
});

test("closing during acquisition never resolves or starts its eventual stream", async () => {
  const controller = new AbortController(); let finish; let resolved = false;
  const prepared = prepareLaunchedPlayback(() => {}, () => new Promise((resolve) => { finish = resolve; }), async () => { resolved = true; }, controller.signal);
  controller.abort(); finish("/watch/1/2");
  assert.equal(await prepared, null); assert.equal(resolved, false);
});

test("closing during resolution discards delivery instead of reopening playback", async () => {
  const controller = new AbortController(); let finish;
  const prepared = prepareLaunchedPlayback(() => {}, async () => "/watch/1/2", () => new Promise((resolve) => { finish = resolve; }), controller.signal);
  await Promise.resolve(); controller.abort(); finish({ source: "hls" });
  assert.equal(await prepared, null);
});

test("playback targets preserve episode/resume context and sanitize optional metadata", () => {
  const target = parsePlaybackTarget("/watch/123/4?tvdbId=5&mediaType=series&name=Show&season=0&episode=2&resume=0&delivery=hls&imdbId=bad&imageUrl=javascript%3Aalert(1)");
  assert.equal(target.torrentId, "123"); assert.equal(target.fileId, "4");
  assert.equal(target.context.seasonNumber, 0); assert.equal(target.context.episodeNumber, 2);
  assert.equal(target.resumeFromStart, true); assert.equal(target.preferCompatibleDelivery, true);
  assert.equal(target.manualPlayback, undefined);
  assert.equal(parsePlaybackTarget("/watch/123/4?manual=1").manualPlayback, true);
  assert.equal(parsePlaybackTarget("/watch/web/123/4?manual=1").manualPlayback, undefined);
  assert.equal(parsePlaybackTarget("/watch/local/12345678-1234-1234-1234-123456789012?manual=1").manualPlayback, undefined);
  assert.equal(target.context.imdbId, null); assert.equal(target.context.imageUrl, null);
  assert.equal(parsePlaybackTarget("/watch/local/12345678-1234-1234-1234-123456789012").assetId, "12345678-1234-1234-1234-123456789012");
  for (const href of ["https://evil.test/watch/1/2", "//evil.test/watch/1/2", "/watch/1/2/../../../api/private", "/watch/1/2\\evil", "/watch/x/y"]) assert.throws(() => parsePlaybackTarget(href));
});

test("standalone close returns to an existing title entry or replaces a direct watch entry", () => {
  assert.equal(standaloneCloseAction("/title/movie/5", "https://novi.test/title/movie/5?source=search", "https://novi.test"), "back");
  for (const referrer of ["", "https://evil.test/title/movie/5", "https://novi.test/title/movie/6", "https://novi.test/"]) assert.equal(standaloneCloseAction("/title/movie/5", referrer, "https://novi.test"), "replace");
});
