import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Exercise the real browser acquisition flow with device/account lookup and time stubbed.
const source = (await readFile(new URL("../app/acquisition-client.ts", import.meta.url), "utf8"))
  .replace('import { previousPlaybackSource } from "./resume-source";', 'const previousPlaybackSource = async () => null; // This fixture has no saved playback history.')
  .replace('"../modules/acquisition/watch-progress.ts"', JSON.stringify(new URL("../modules/acquisition/watch-progress.ts", import.meta.url).href))
  .replace('"./torbox-retry"', JSON.stringify(new URL("../app/torbox-retry.ts", import.meta.url).href))
  .replace('"./browser-timers.ts"', JSON.stringify(new URL("../app/browser-timers.ts", import.meta.url).href))
  .replace('import { clientDeviceId, measuredWebDeviceForPlayback } from "./client-device";', 'const clientDeviceId = () => "device_fixture"; const measuredWebDeviceForPlayback = () => ({ id: clientDeviceId() });')
  .replace('import { getActiveAccount } from "@/modules/accounts/client";', 'const getActiveAccount = () => ({ id: "fixture-user" });');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { acquireWatch } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

test("direct-download acquisition skips local media and carries download/device preferences through polling", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  const phases = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) {
        const query = new URL(url, "https://novi.test").searchParams;
        assert.equal(query.get("download"), "1"); assert.equal(query.get("directOnly"), "1");
        assert.equal(query.get("preferCompatible"), "1"); assert.equal(query.get("preferSdr"), "1");
        return Response.json({ state: "ready", streamHref: "/watch/5/0" });
      }
      const body = JSON.parse(options.body); phases.push(body.phase);
      assert.equal(body.download, true); assert.equal(body.directOnly, true);
      return Response.json({ state: "preparing", jobId: "5" });
    };
    assert.equal(await acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, () => {}, undefined, { download: true, directOnly: true, preferCompatible: true, preferSdr: true, resume: false }), "/watch/5/0");
    assert.deepEqual(phases, ["acquire"]);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});

test("a deleted preparing torrent is reacquired and repeated disappearance is bounded", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  const title = { tvdbId: 1, mediaType: "series", name: "Example", year: "2020", runtimeMinutes: 60 };
  const target = { kind: "episode", seasonNumber: 1, episodeNumber: 2 };
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  try {
    const requests = [];
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) return Response.json({ state: "missing" });
      const body = JSON.parse(options.body); requests.push(body);
      return Response.json(requests.length === 1 ? { state: "preparing", jobId: "deleted" } : { state: "ready", streamHref: "/watch/99/1" });
    };
    assert.equal(await acquireWatch(title, target, () => {}), "/watch/99/1");
    assert.deepEqual(requests.map(item => item.phase), ["acquire", "acquire"]);
    assert.equal(requests[1].episode, 2); assert.equal(requests[1].runtimeMinutes, 60);
    let acquisitions = 0;
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) return Response.json({ state: "missing" });
      const { phase } = JSON.parse(options.body);
      if (phase === "acquire") acquisitions++;
      return Response.json(phase === "local" ? { state: "missing" } : { state: "preparing", jobId: "deleted" });
    };
    await assert.rejects(acquireWatch(title, target, () => {}), /not made the selected release available/);
    assert.equal(acquisitions, 3);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});


test("compatibility rejections are retried immediately without consuming missing-copy retries", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  let acquisitions = 0, polls = 0;
  const bodies = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) { polls++; return Response.json({ state: "missing" }); }
      const body = JSON.parse(options.body); bodies.push(body);
      if (body.phase === "local" || body.phase === "torbox") return Response.json({ state: "missing" });
      acquisitions++;
      return Response.json(acquisitions < 4
        ? { state: "incompatible", jobId: String(acquisitions), rejectedSource: `/watch/${acquisitions}/1`, detail: "Unsupported HDR" }
        : { state: "ready", streamHref: "/watch/4/1" });
    };
    const messages = [];
    assert.equal(await acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, message => messages.push(message)), "/watch/4/1");
    assert.equal(acquisitions, 4); assert.equal(polls, 0);
    assert.deepEqual(bodies.at(-1).excludedSources, ["/watch/1/1", "/watch/2/1", "/watch/3/1"]);
    assert.ok(messages.some(message => /compatible release/.test(message)));
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});

test("temporarily missing metadata is polled before submitting another torrent", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  let acquisitions = 0, polls = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) {
        polls++;
        return Response.json(polls < 3 ? { state: "missing" } : { state: "ready", streamHref: "/watch/44/1" });
      }
      const body = JSON.parse(options.body);
      if (body.phase === "acquire") acquisitions++;
      return Response.json(body.phase === "local" || body.phase === "torbox" ? { state: "missing" } : { state: "preparing", jobId: "44" });
    };
    assert.equal(await acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, () => {}), "/watch/44/1");
    assert.equal(acquisitions, 1); assert.equal(polls, 3);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});

test("polling follows the replacement job ID returned by the server", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  const jobs = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) {
        jobs.push(new URL(url, "https://novi.test").searchParams.get("jobId"));
        return Response.json(jobs.length === 1 ? { state: "preparing", jobId: "55", progress: .5 } : { state: "ready", streamHref: "/watch/55/1" });
      }
      const body = JSON.parse(options.body);
      return Response.json(body.phase === "local" ? { state: "missing" } : { state: "preparing", jobId: "44" });
    };
    assert.equal(await acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, () => {}), "/watch/55/1");
    assert.deepEqual(jobs, ["44", "55"]);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});


test("repeated incompatible copies stop with a compatibility error, not a missing-copy error", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  let acquisitions = 0, polls = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) { polls++; return Response.json({ state: "missing" }); }
      const body = JSON.parse(options.body);
      if (body.phase === "local") return Response.json({ state: "missing" });
      if (body.phase === "acquire") acquisitions++;
      return Response.json({ state: "incompatible", jobId: String(acquisitions + 1), rejectedSource: `/watch/${acquisitions + 1}/1` });
    };
    await assert.rejects(acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, () => {}), /could not find a compatible playable release/);
    assert.equal(acquisitions, 5); assert.equal(polls, 0);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});

test("cancelling during missing metadata checks stops without reacquiring", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  const controller = new AbortController();
  let acquisitions = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) { controller.abort(); return Response.json({ state: "missing" }); }
      const body = JSON.parse(options.body);
      if (body.phase === "acquire") acquisitions++;
      return Response.json(body.phase === "local" ? { state: "missing" } : { state: "preparing", jobId: "44" });
    };
    await assert.rejects(acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, () => {}, controller.signal), { name: "AbortError" });
    assert.equal(acquisitions, 1);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});


test("SDR recovery preference and failed-source exclusions survive polling and reacquisition", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  let acquisitions = 0; const requests = [], polls = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      if (!options?.body) { polls.push(new URL(url, "https://novi.test")); return Response.json({ state: "missing" }); }
      const body = JSON.parse(options.body); requests.push(body);
      if (body.phase === "acquire") acquisitions++;
      return Response.json(body.phase === "local" || body.phase === "torbox" ? { state: "missing" } : acquisitions === 1 ? { state: "preparing", jobId: "44" } : { state: "ready", streamHref: "/watch/55/1" });
    };
    assert.equal(await acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Example", year: "2020" }, { kind: "title" }, () => {}, undefined, { preferSdr: true, excludedSources: ["/watch/22/1"] }), "/watch/55/1");
    assert.equal(acquisitions, 2); assert.equal(polls.length, 3);
    assert.ok(requests.every(body => body.preferSdr === true && body.excludedSources.includes("/watch/22/1")));
    assert.ok(polls.every(url => url.searchParams.get("preferSdr") === "1" && JSON.parse(url.searchParams.get("excludedSources")).includes("/watch/22/1")));
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});

test("busy search sources show a countdown, search once more, and otherwise explain the wait", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  const busy = (seconds) => Response.json({ type: "https://novi.local/problems/search_sources_busy", status: 503, retryAfterSeconds: seconds,
    detail: `Some search sources are temporarily busy (2 of 3 didn't answer), and the ones that did had no copy of this title. This usually clears up on its own. Try again in about ${seconds > 90 ? "4 minutes" : "a minute"}.` },
    { status: 503, headers: { "retry-after": String(seconds), "content-type": "application/problem+json" } });
  try {
    const requests = [], messages = [];
    globalThis.fetch = async (url, options) => {
      if (url === "/api/v1/devices/register") return Response.json({});
      requests.push(JSON.parse(options.body));
      return requests.length === 1 ? busy(3) : Response.json({ state: "ready", streamHref: "/watch/7/1" });
    };
    assert.equal(await acquireWatch({ tvdbId: 4929, mediaType: "movie", name: "Frosty the Snowman", year: "1969" }, { kind: "title" }, message => messages.push(message), undefined, { resume: false }), "/watch/7/1");
    assert.deepEqual(requests.map(item => item.retryReason ?? null), [null, "sources-busy"]);
    assert.ok(messages.includes("Some search sources are busy right now. This is temporary. Searching again in 3 seconds…"), messages.join("\n"));
    assert.ok(messages.includes("Some search sources are busy right now. This is temporary. Searching again in 1 second…"));
    let calls = 0;
    globalThis.fetch = async (url) => { if (url === "/api/v1/devices/register") return Response.json({}); calls++; return busy(240); };
    await assert.rejects(acquireWatch({ tvdbId: 4929, mediaType: "movie", name: "Frosty the Snowman", year: "1969" }, { kind: "title" }, () => {}, undefined, { resume: false }), /Try again in about 4 minutes\./);
    assert.equal(calls, 1, "long waits are left to the viewer instead of holding the player open");
    calls = 0;
    globalThis.fetch = async (url) => { if (url === "/api/v1/devices/register") return Response.json({}); calls++; return busy(30); };
    await assert.rejects(acquireWatch({ tvdbId: 4929, mediaType: "movie", name: "Frosty the Snowman", year: "1969" }, { kind: "title" }, () => {}, undefined, { resume: false }), /temporarily busy/);
    assert.equal(calls, 2, "only one automatic retry");
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});
