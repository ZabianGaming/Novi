import assert from "node:assert/strict";
import test from "node:test";
import { findLinks, linkScope } from "../modules/acquisition/link-finder.ts";
import { linkWorkflowId, requestLinkSearch } from "../modules/acquisition/link-workflow-binding.ts";
import { createListLinksTask, NIGHTLY_LINK_LIMIT } from "../modules/maintenance/list-links.ts";

const ACCOUNT = "a".repeat(64);
const profile = { preset: "balanced", gbPerHour: 1 };
const show = (seasons) => seasons.flatMap((count, index) => Array.from({ length: count }, (_, number) => ({
  season: index + 1, episode: number + 1, name: null, absolute: null, runtimeMinutes: 45, seasonEpisodes: count })));

function fixture({ aired = [], released = true, ended = false, saved = [], packSaves = [], answers = {}, account = ACCOUNT, packError } = {}) {
  const calls = { searches: [], sleeps: [], packs: [], started: 0, finished: null };
  const links = new Set(saved);
  const deps = {
    account: async () => account,
    title: async () => ({ title: "Example", titleAliases: [], year: "2020", imdbId: null, isAnime: false, runtimeMinutes: 100, released, ended, aired }),
    covered: async keys => keys.filter(key => links.has(key)),
    pack: async season => { calls.packs.push(season); if (packError) throw packError; packSaves.forEach(key => links.add(key)); },
    search: async (_title, episode) => {
      const key = episode ? episode.season * 10000 + episode.episode : 0;
      calls.searches.push(key);
      return (answers[key] ?? []).shift() ?? { state: "linked" };
    },
    recordStart: async () => { calls.started++; },
    recordFinish: async (_params, outcome, wasEnded) => { calls.finished = [outcome, wasEnded]; },
  };
  const steps = { run: (_name, action) => action(), sleep: async (_name, seconds) => { calls.sleeps.push(seconds); } };
  return { calls, run: params => findLinks({ account: ACCOUNT, mediaType: "movie", tvdbId: 7, season: 0, episode: 0, profile, source: "list", ...params }, deps, steps) };
}
const series = { mediaType: "series", season: 1, episode: 1 };
const busy = { state: "busy", retryAfter: 240 }, none = { state: "none" };

test("a listed movie is searched once and skipped when it already has a working link", async () => {
  const fresh = fixture();
  assert.equal(await fresh.run({ delaySeconds: 90 }), "linked");
  assert.deepEqual([fresh.calls.searches, fresh.calls.sleeps, fresh.calls.started, fresh.calls.finished], [[0], [90], 0, ["linked", false]]);
  const saved = fixture({ saved: [0] });
  assert.equal(await saved.run(), "linked"); assert.deepEqual(saved.calls.searches, []);
  const upcoming = fixture({ released: false });
  assert.equal(await upcoming.run(), "unreleased"); assert.deepEqual(upcoming.calls.searches, []);
  assert.equal(await fixture({ answers: { 0: [none] } }).run(), "nothing");
  assert.equal(await fixture({ account: "b".repeat(64) }).run(), "account-changed");
});

test("a listed show tries a pack first, then the next three episodes from the viewer's position", async () => {
  const packed = fixture({ aired: show([8]), packSaves: [10001, 10002, 10003] });
  assert.equal(await packed.run(series), "linked");
  assert.deepEqual([packed.calls.packs, packed.calls.searches], [[1], []]);
  // Watched through S1E7: the next episodes cross into season 2.
  const across = fixture({ aired: show([8, 4]), answers: { 20001: [none] }, packError: new Error("sources down") });
  assert.equal(await across.run({ ...series, episode: 8 }), "partial");
  assert.deepEqual([across.calls.packs, across.calls.searches], [[1], [10008, 20001, 20002]]);
  // The position after a finale starts at the next aired season, and caught-up shows need nothing.
  const finale = fixture({ aired: show([2, 1]) });
  await finale.run({ ...series, episode: 3 }); assert.deepEqual([finale.calls.packs, finale.calls.searches], [[], [20001]]);
  const caughtUp = fixture({ aired: show([2]) });
  assert.equal(await caughtUp.run({ ...series, episode: 3 }), "linked"); assert.deepEqual(caughtUp.calls.searches, []);
});

test("busy sources are retried after a wait: for hours for a viewer, briefly for lists", async () => {
  const viewer = fixture({ aired: show([4]), answers: { 10002: [busy, busy, { state: "linked" }] } });
  assert.equal(await viewer.run({ ...series, episode: 2, source: "playback" }), "linked");
  assert.deepEqual([viewer.calls.packs, viewer.calls.searches, viewer.calls.sleeps, viewer.calls.started], [[], [10002, 10002, 10002], [240, 300], 1]);
  const nightly = fixture({ answers: { 0: Array(10).fill(busy) } });
  assert.equal(await nightly.run(), "busy"); assert.deepEqual(nightly.calls.sleeps, [300, 900]);
  const waiting = fixture({ answers: { 0: Array(10).fill(busy) } });
  assert.equal(await waiting.run({ source: "playback" }), "busy"); assert.equal(waiting.calls.searches.length, 8);
  const unaired = fixture({ aired: show([1]) });
  assert.equal(await unaired.run({ ...series, episode: 2, source: "playback" }), "unreleased");
});

test("the Workflow starts once a day per title and reason, and reports an outage honestly", async () => {
  const params = { account: ACCOUNT, mediaType: "series", tvdbId: 7, season: 2, episode: 3, profile, source: "playback" };
  assert.equal(linkScope(params), 20003); assert.equal(linkScope({ ...params, source: "list" }), 0);
  const id = linkWorkflowId(params, new Date("2026-12-27T10:00:00Z"));
  assert.equal(id, "link-aaaaaaaaaaaaaaaa-playback-series-7-20003-20261227"); assert.ok(id.length <= 100);
  assert.equal(await requestLinkSearch(params, undefined), "unavailable");
  assert.equal(await requestLinkSearch(params, { create: async () => ({}) }), "started");
  const duplicate = async () => { throw new Error("instance exists"); };
  assert.equal(await requestLinkSearch(params, { create: duplicate, get: async () => ({ status: async () => ({ status: "running" }) }) }), "already-requested");
  assert.equal(await requestLinkSearch(params, { create: duplicate, get: async () => { throw new Error("not found"); } }), "unavailable");
});

test("the nightly task starts staggered searches in batches and stops at its nightly limit", async () => {
  const signal = new AbortController().signal, starts = [];
  const row = (tvdb_id, extra = {}) => ({ media_type: "movie", tvdb_id, season: 0, episode: 0, profile: null, source: "list", ...extra });
  let rows = Array.from({ length: 8 }, (_, index) => row(index + 1));
  const task = createListLinksTask({ account: async () => ACCOUNT, claim: async (_account, limit) => rows.slice(0, limit), start: async params => { starts.push(params); return params.tvdbId !== 2; } });
  const first = await task.run({ cursor: null, signal, limit: 8 });
  assert.deepEqual(first, { outcome: "more", result: { started: 7, skipped: 1 }, cursor: { started: 7, skipped: 1 } });
  assert.deepEqual(starts[0].profile, { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" });
  rows = [row(20)];
  const second = await task.run({ cursor: first.cursor, signal, limit: 8 });
  assert.deepEqual(second, { outcome: "done", result: { started: 8, skipped: 1 } });
  assert.deepEqual([starts[0], starts[7], starts[8]].map(entry => entry.delaySeconds), [0, 315, 360], "the second batch of a tick follows the first");
  rows = Array.from({ length: 8 }, (_, index) => row(index + 30));
  assert.equal((await task.run({ cursor: { started: NIGHTLY_LINK_LIMIT - 8 }, signal, limit: 8 })).outcome, "done");
  const unconfigured = createListLinksTask({ account: async () => null, claim: async () => { throw new Error("must not run"); }, start: async () => true });
  assert.equal((await unconfigured.run({ cursor: null, signal, limit: 8 })).outcome, "skipped");
});
