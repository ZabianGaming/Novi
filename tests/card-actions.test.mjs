import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { continueDismissed, normalizeContinueDismissals, validContinueTarget } from "../modules/playback/continue-dismissals.ts";
import * as httpProblem from "../modules/http/problem.ts";

function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Date, Response, Request, console, require: name => { if (name === "@/modules/http/problem") return httpProblem; if (!(name in dependencies)) throw Error("Unexpected dependency: " + name); return dependencies[name]; } });
  return exports;
}
const playbackKey = value => value.mediaType === "movie" ? `movie:${value.tvdbId}` : `series:${value.tvdbId}:s${value.seasonNumber}:e${value.episodeNumber}`;

test("continue dismissal validation is bounded, title-scoped and expires after newer viewing", () => {
  const dismissals = normalizeContinueDismissals({ "movie:1": "2026-10-27T12:00:00Z", "series:1": "invalid", "__proto__": "bad", "book:1": "2026-10-27" });
  assert.deepEqual(dismissals, { "movie:1": "2026-10-27T12:00:00Z" });
  assert.equal(continueDismissed({ mediaType: "movie", tvdbId: 1, watchedAt: "2026-10-27T11:00:00Z" }, dismissals), true);
  assert.equal(continueDismissed({ mediaType: "series", tvdbId: 1, watchedAt: "2026-10-27T11:00:00Z" }, dismissals), false);
  assert.equal(continueDismissed({ mediaType: "movie", tvdbId: 1, watchedAt: "2026-10-27T13:00:00Z" }, dismissals), false);
  assert.equal(Object.keys(normalizeContinueDismissals(Object.fromEntries(Array.from({ length: 110 }, (_, i) => [`movie:${i+1}`, new Date(1000+i).toISOString()])))).length, 100);
  assert.equal(validContinueTarget({ mediaType: "series", tvdbId: 1, expectedUserId: "owner" }), true);
  for (const value of [{ mediaType: "book", tvdbId: 1, expectedUserId: "owner" }, { mediaType: "movie", tvdbId: 0, expectedUserId: "owner" }, { mediaType: "movie", tvdbId: 1 }, { mediaType: "movie", tvdbId: 1, expectedUserId: "owner", userId: "other" }]) assert.equal(validContinueTarget(value), false);
});

test("dismissal suppresses movie resumes and generated next episodes without changing progress", async () => {
  const { resolveContinueWatching } = load("../app/home-personal-rows.ts", {
    "./playback-history": { playbackKey, resumable: row => !row.completed && row.positionSeconds > 0 },
    "./recommendations-client": { fetchTitleDetail: async () => null },
    "@/modules/tvdb/release": { isUpcomingRelease: () => false },
    "@/modules/playback/continue-dismissals": { continueDismissed },
  });
  const movie = { mediaType: "movie", tvdbId: 1, name: "Movie", key: "movie:1", playbackHref: "/watch/1/1", positionSeconds: 90, durationSeconds: 600, completed: false, watchedAt: "2026-10-27T11:00:00Z" };
  const series = { ...movie, mediaType: "series", tvdbId: 2, key: "series:2:s1:e1", seasonNumber: 1, episodeNumber: 1, completed: true };
  const detail = { tvdbId: 2, name: "Series", genres: [], seasons: [{ episodes: [{ seasonNumber: 1, episodeNumber: 1, tvdbId: 21 }, { seasonNumber: 1, episodeNumber: 2, tvdbId: 22 }] }] };
  const history = [movie, series], snapshot = JSON.stringify(history);
  const resolve = dismissals => resolveContinueWatching(history, [], async type => type === "series" ? detail : null, async () => new Set(), dismissals);
  const continuing = await resolve({});
  assert.equal(continuing.length, 2);
  assert.equal(continuing.find(item => item.mediaType === "series").target.episodeNumber, 2);
  assert.equal((await resolve({ "movie:1": "2026-10-27T12:00:00Z", "series:2": "2026-10-27T12:00:00Z" })).length, 0);
  assert.equal(JSON.stringify(history), snapshot, "positions, completion and watched time are not mutated");
  movie.watchedAt = "2026-10-27T13:00:00Z";
  assert.equal((await resolve({ "movie:1": "2026-10-27T12:00:00Z" })).length, 2);
});

test("continue preferences use authenticated account metadata and preserve unrelated settings", async () => {
  const user = { id: "owner", user_metadata: { novi_streaming_profile: { preset: "balanced" }, novi_continue_dismissals: {} } };
  let fail = false;
  class PersonalDataError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const store = load("../modules/playback/continue-store.ts", {
    "../accounts/personal-data-cloud": { PersonalDataError, clientFor: async id => { assert.equal(id, "owner"); return { auth: { getUser: async () => ({ data: { user }, error: null }), updateUser: async ({ data }) => { if (fail) return { error: new Error("private failure") }; Object.assign(user.user_metadata, data); return { error: null }; } } }; } },
    "../accounts/supabase-config": { getSupabaseAuthConfiguration: () => ({ testMode: false }) },
    "../runtime": { getRuntimeBindings: () => { throw Error("No local fallback allowed"); } }, "../persistence": {},
    "./continue-dismissals": { normalizeContinueDismissals },
  });
  await store.dismissContinueTitle("owner", "series:2");
  assert.ok((await store.readContinueDismissals("owner"))["series:2"]);
  assert.deepEqual(user.user_metadata.novi_streaming_profile, { preset: "balanced" });
  fail = true;
  await assert.rejects(store.dismissContinueTitle("owner", "movie:1"), error => error.status === 503 && !error.message.includes("private failure"));
  assert.equal(user.user_metadata.novi_continue_dismissals["movie:1"], undefined);
});

test("continue routes reject signed-out and changed accounts before writing", async () => {
  let actor = null, writes = 0;
  const route = load("../app/api/v1/continue-watching/route.ts", {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => actor },
    "@/modules/accounts/personal-data-error": { personalDataProblem: () => Response.json({}, { status: 503 }) },
    "@/modules/playback/continue-store": { readContinueDismissals: async () => ({}), dismissContinueTitle: async () => { writes++; return {}; } },
    "@/modules/playback/continue-dismissals": { validContinueTarget, continueTitleKey: item => `${item.mediaType}:${item.tvdbId}` },
  });
  const request = () => new Request("https://novi.test/api/v1/continue-watching", { method: "PUT", body: JSON.stringify({ mediaType: "movie", tvdbId: 1, expectedUserId: "owner" }) });
  assert.equal((await route.GET()).status, 401); assert.equal((await route.PUT(request())).status, 401);
  actor = { id: "another-account" };
  assert.equal((await route.PUT(request())).status, 409); assert.equal(writes, 0);
  actor = { id: "owner" };
  assert.equal((await route.PUT(request())).status, 200); assert.equal(writes, 1);
});

test("card watched actions target an episode or released series episodes and carry account identity", async () => {
  const calls = [], item = { mediaType: "series", tvdbId: 2, name: "Series" };
  const { markCardWatched } = load("../app/card-progress-actions.ts", {
    "./home-personal-rows": { resolveContinueWatching: async () => [] },
    "@/modules/tvdb/release": { isUpcomingRelease: value => value.releaseDate === "future" },
    "./recommendations-client": { fetchTitleDetail: async () => ({ seasons: [{ episodes: [{ seasonNumber: 1, episodeNumber: 1, tvdbId: 21 }, { seasonNumber: 1, episodeNumber: 2, tvdbId: 22, aired: "future" }] }] }) },
    "./acquisition-client": { contextFor: (title, target) => ({ ...title, ...target }) },
    "./playback-history": { playbackKey, readPlaybackHistory: () => [], syncPlaybackHistory: async () => {}, setPlaybackWatchedMany: async (...args) => { calls.push(args); return true; } },
  });
  await markCardWatched(item, true, "owner", { kind: "episode", seasonNumber: 1, episodeNumber: 2 });
  assert.equal(calls[0][0].length, 1); assert.equal(calls[0][0][0].episodeNumber, 2);
  await markCardWatched(item, true, "owner");
  assert.equal(calls[1][0].length, 1); assert.equal(calls[1][0][0].episodeNumber, 1);
  assert.equal(calls[1][2], "owner");
});

test("card menus only offer watched/reset and continue removal actions when relevant", async () => {
  const { resolveContinueWatching } = load("../app/home-personal-rows.ts", {
    "./playback-history": { playbackKey, resumable: row => !row.completed && row.positionSeconds > 0 },
    "./recommendations-client": { fetchTitleDetail: async () => null },
    "@/modules/tvdb/release": { isUpcomingRelease: () => false },
    "@/modules/playback/continue-dismissals": { continueDismissed },
  });
  let metadataCalls = 0;
  const detail = { tvdbId: 2, name: "Series", genres: [], seasons: [{ episodes: [{ seasonNumber: 1, episodeNumber: 1, tvdbId: 21 }, { seasonNumber: 1, episodeNumber: 2, tvdbId: 22 }] }] };
  const { cardActionState } = load("../app/card-progress-actions.ts", {
    "./home-personal-rows": { resolveContinueWatching },
    "@/modules/tvdb/release": { isUpcomingRelease: () => false },
    "./recommendations-client": { fetchTitleDetail: async () => { metadataCalls++; return detail; } },
    "./acquisition-client": {}, "./playback-history": {},
  });
  const movie = { mediaType: "movie", tvdbId: 1, name: "Movie" };
  const partial = { ...movie, playbackHref: "/watch/1/1", key: "movie:1", positionSeconds: 45, completed: false, watchedAt: "2026-10-27T11:00:00Z" };
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(await cardActionState(movie, [], {})), { canMarkUnwatched: false, inContinueWatching: false });
  assert.equal(metadataCalls, 0, "unstarted titles need no metadata lookup");
  assert.deepEqual(plain(await cardActionState(movie, [partial], {})), { canMarkUnwatched: true, inContinueWatching: true });
  assert.deepEqual(plain(await cardActionState(movie, [{ ...partial, completed: true }], {})), { canMarkUnwatched: true, inContinueWatching: false });
  assert.equal((await cardActionState(movie, [partial], { "movie:1": "2026-10-27T12:00:00Z" })).inContinueWatching, false);
  const series = { mediaType: "series", tvdbId: 2, name: "Series" };
  const first = { ...partial, ...series, key: "series:2:s1:e1", seasonNumber: 1, episodeNumber: 1, completed: true };
  const next = { kind: "episode", seasonNumber: 1, episodeNumber: 2 };
  assert.deepEqual(plain(await cardActionState(series, [first], {}, next)), { canMarkUnwatched: false, inContinueWatching: true });
  assert.deepEqual(plain(await cardActionState(series, [first, { ...first, key: "series:2:s1:e2", episodeNumber: 2 }], {})), { canMarkUnwatched: true, inContinueWatching: false });
  assert.equal((await cardActionState(series, [first], { "series:2": "2026-10-27T12:00:00Z" }, next)).inContinueWatching, false);
});
