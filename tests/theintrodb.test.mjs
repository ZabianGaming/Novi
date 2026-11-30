import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { introSkipDecision } from "../modules/playback/intro-markers.ts";
import { communityIntroForRuntime, lookupTheIntroDb, matchTheIntroDb, theIntroDbEpisode } from "../modules/playback/theintrodb.ts";

const episode = { series: 364412, season: 1, episode: 4 };
const intro = { start_ms: 5004, end_ms: 94053, confidence: 0.99, submission_count: 8 };
const payload = { tvdb_id: episode.series, type: "tv", season: episode.season, episode: episode.episode,
  group_duration_ms: 3413000, intro: [intro], credits: [{ start_ms: 3330000, end_ms: null }] };

test("matches one corroborated intro to a close, known release group and ignores credits", () => {
  assert.deepEqual(theIntroDbEpisode("item_series_tvdb_364412_s1_e4"), episode);
  assert.equal(theIntroDbEpisode("item_movie_tvdb_364412"), null);
  const matched = matchTheIntroDb(payload, episode, 3415000);
  assert.equal(matched.status, "matched");
  assert.deepEqual(matched.intro, { startSeconds: 5.004, endSeconds: 94.053, durationSeconds: 3415 });
  assert.equal(matchTheIntroDb({ ...payload, intro: [{ ...intro, start_ms: null }] }, episode, 3415000).intro.startSeconds, 0);
});

test("refuses unknown groups, different episodes, unsupported ranges and conflicts", () => {
  assert.equal(matchTheIntroDb(payload, episode, 3415001).status, "version-mismatch");
  assert.equal(matchTheIntroDb({ ...payload, group_duration_ms: null }, episode, 3415000).status, "version-mismatch");
  assert.equal(matchTheIntroDb({ ...payload, episode: 5 }, episode, 3415000).status, "ambiguous");
  assert.equal(matchTheIntroDb({ ...payload, intro: [] }, episode, 3415000).status, "no-data");
  assert.equal(matchTheIntroDb({ ...payload, intro: [intro, intro] }, episode, 3415000).status, "ambiguous");
  for (const modified of [{ submission_count: 1 }, { confidence: 0.89 }, { end_ms: 160000 }, { end_ms: Infinity }, { start_ms: -1 }]) {
    assert.equal(matchTheIntroDb({ ...payload, intro: [{ ...intro, ...modified }] }, episode, 3415000).status, "ambiguous");
  }
  assert.equal(matchTheIntroDb({ ...payload, recap: [{ start_ms: 0, end_ms: 8000 }] }, episode, 3415000).status, "ambiguous");
});

test("a small runtime mismatch keeps the intro start and adds only the excess to the lead-in", () => {
  const marker = { ...intro, end_ms: 99433 };
  const cut = { ...payload, group_duration_ms: 3376000, intro: [marker] };
  for (const durationMs of [3380000, 3372000]) {
    const result = matchTheIntroDb(cut, episode, durationMs);
    assert.equal(result.status, "version-mismatch", "Curator cannot use the fallback as a verified reference");
    assert.equal(result.intro, undefined);
    assert.deepEqual(result.approximateIntro, { startSeconds: 5.004, endSeconds: 97.433, durationSeconds: durationMs / 1000 });
    assert.equal(introSkipDecision(result.approximateIntro, 5, durationMs / 1000), "before-intro");
    assert.equal(introSkipDecision(result.approximateIntro, 6, durationMs / 1000), 95.433);
    assert.equal(introSkipDecision(result.approximateIntro, 96, durationMs / 1000), "after-intro");
  }
  assert.ok(matchTheIntroDb(cut, episode, 3381000).approximateIntro);
  assert.equal(matchTheIntroDb(cut, episode, 3381001).approximateIntro, undefined);
  for (const weak of [{ confidence: 0.94 }, { submission_count: 2 }, { end_ms: 10004 }]) {
    assert.equal(matchTheIntroDb({ ...cut, intro: [{ ...marker, ...weak }] }, episode, 3381000).approximateIntro, undefined);
  }
  assert.equal(matchTheIntroDb({ ...cut, recap: [{ start_ms: 0, end_ms: 8000 }] }, episode, 3380000).approximateIntro, undefined);
});

test("a prepared reference is revalidated against the browser runtime", () => {
  const reference = { startSeconds: 5.004, endSeconds: 99.155, durationSeconds: 3563, allowApproximation: true };
  assert.deepEqual(communityIntroForRuntime(reference, 3565000), { approximate: false, intro: { startSeconds: 5.004, endSeconds: 99.155, durationSeconds: 3565 } });
  assert.equal(communityIntroForRuntime(reference, 3567000).intro.endSeconds, 97.155);
  assert.equal(communityIntroForRuntime(reference, 3568100), undefined);
});

test("retries a transient provider failure once and treats a missing episode as final", async () => {
  let attempts = 0;
  const send = async () => ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json(payload);
  assert.equal((await lookupTheIntroDb(episode, 3414900, send)).status, "matched");
  assert.equal(attempts, 2);
  const absent = async () => { attempts++; return new Response(null, { status: 404 }); };
  assert.equal((await lookupTheIntroDb({ ...episode, episode: 7 }, 3414900, absent)).status, "no-data");
  assert.equal(attempts, 3);
});

test("the Workers runtime authenticates to TheIntroDB and handles redirects without following them", async () => {
  const { outputFiles } = await build({
    stdin: { resolveDir: fileURLToPath(new URL("../", import.meta.url)), contents: `
      import { lookupTheIntroDb } from "./modules/playback/theintrodb.ts";
      export default { async fetch(request) {
        const episode = Number(new URL(request.url).pathname.slice(1));
        return Response.json(await lookupTheIntroDb({ series: 364412, season: 1, episode }, 3415000));
      } };
    ` },
    bundle: true,
    format: "esm",
    write: false,
  });
  const requests = [];
  const worker = new Miniflare({
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: "2026-01-01",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { NOVI_THEINTRODB_API_KEY: " fixture-key " },
    outboundService: request => {
      const url = new URL(request.url);
      requests.push({ url: url.origin + url.pathname, authorization: request.headers.get("authorization") });
      return url.searchParams.get("episode") === "4"
        ? Response.json(payload)
        : Response.redirect("https://different-provider.example/intro");
    },
  });
  try {
    const matched = await worker.dispatchFetch("https://novi.test/4");
    assert.equal((await matched.json()).status, "matched");
    const redirected = await worker.dispatchFetch("https://novi.test/6");
    assert.equal((await redirected.json()).status, "unavailable");
    assert.deepEqual(requests, [
      { url: "https://api.theintrodb.org/v4/media", authorization: "Bearer fixture-key" },
      { url: "https://api.theintrodb.org/v4/media", authorization: "Bearer fixture-key" },
    ]);
  } finally {
    await worker.dispose();
  }
});

test("provider quota-service errors preserve HTTP status and record only known error codes", async () => {
  const result = await lookupTheIntroDb({ ...episode, episode: 19 }, 3415000, async () =>
    Response.json({ error: "Failed to check usage limits. Please try again later.", details: "private response text" }, { status: 500 }));
  assert.equal(result.httpStatus, 500);
  assert.deepEqual(result.providerDiagnostics, { responseFormat: "json", authenticated: false, errorCode: "usage_limit_check_failed" });
  const challenged = await lookupTheIntroDb({ ...episode, episode: 20 }, 3415000, async () =>
    new Response("<html>private challenge text</html>", { status: 403, headers: { "content-type": "text/html", "cf-mitigated": "challenge" } }));
  assert.deepEqual(challenged.providerDiagnostics, { responseFormat: "html", authenticated: false, edgeChallenge: true });
});

test("public lookup sends only episode coordinates and runtime, caches and pauses after rate limits", async () => {
  let calls = 0;
  const send = async (request, init) => {
    calls++;
    assert.equal(request.origin, "https://api.theintrodb.org");
    assert.equal(request.pathname, "/v4/media");
    assert.deepEqual([...request.searchParams.keys()].sort(), ["details", "duration_ms", "episode", "merge_unknown", "season", "tvdb_id"]);
    assert.equal(request.searchParams.get("merge_unknown"), "false");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    return calls === 1 ? Response.json(payload) : Response.json({ code: "specific_media_usage_limit_exceeded", details: "private response text" }, {
      status: 429, headers: {
        "retry-after": "10", "x-ratelimit-limit": "30", "x-ratelimit-remaining": "29", "x-usagelimit-remaining": "4825",
        "x-usagelimit-specificmedia-remaining": "0", "x-usagelimit-specificmedia-reset": "123", "x-usagelimit-limit": "unparseable",
      },
    });
  };
  assert.equal((await lookupTheIntroDb(episode, 3415000, send)).status, "matched");
  assert.equal((await lookupTheIntroDb(episode, 3415000, send)).status, "matched");
  assert.equal(calls, 1);
  const limited = await lookupTheIntroDb({ ...episode, episode: 5 }, 3415000, send);
  assert.equal(limited.status, "unavailable");
  assert.equal(limited.httpStatus, 429);
  assert.deepEqual(limited.providerDiagnostics, {
    responseFormat: "json", authenticated: false, retryAfterSeconds: 10, burstLimit: 30, burstRemaining: 29, dailyRemaining: 4825,
    mediaRemaining: 0, mediaResetSeconds: 123, errorCode: "specific_media_usage_limit_exceeded",
  });
  assert.equal((await lookupTheIntroDb({ ...episode, episode: 5 }, 3415000, send)).fromCache, true);
  assert.equal((await lookupTheIntroDb({ ...episode, episode: 6 }, 3415000, send)).status, "unavailable");
  assert.equal(calls, 2);
});
