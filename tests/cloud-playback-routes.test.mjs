import * as linkLifetime from "../modules/torbox/link-lifetime.ts";
import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { PlaybackStorageError } from "../modules/playback/cloud-session-store.ts";
import { SourceStorageError } from "../modules/media-sources/cloud-store.ts";
import { ActivityStorageError } from "../modules/observability/cloud-store.ts";
import { directFormatAllowed, videoCodecHint } from "../modules/acquisition/direct-format.ts";
import { isFirefoxBrowser, isMp4Name } from "../modules/playback/mp4-layout.ts";
import { mayStartInAnotherLanguage } from "../modules/acquisition/release-language.ts";
import * as quality from "../modules/library/quality.ts";
import * as httpProblem from "../modules/http/problem.ts";
import * as sourceKey from "../modules/torbox/source-key.ts";
import * as introMarkers from "../modules/playback/intro-markers.ts";
import * as creditsMarkers from "../modules/playback/credits-markers.ts";
import { seriesIntroForRuntime } from "../modules/playback/series-intro-default.ts";
import { theIntroDbEpisode } from "../modules/playback/theintrodb.ts";

const secret = "SDK key=secret https://signed.example.test/file?token=secret";
class InvalidTransition extends Error {}
class ProviderError extends Error {}
function compile(path, dependencies, env = {}) {
  const context = { exports: {}, Response, Request, URL, Date, TextDecoder, performance, crypto, process: { env }, require(name) { if (name === "@/modules/http/problem") return httpProblem; if (name === "@/modules/torbox/source-key") return sourceKey; if (name.endsWith("/torbox/link-lifetime")) return linkLifetime; if (name.includes("/deployment/profile")) return dependencies[name]?.deploymentMode ? dependencies[name] : deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities; if (name.endsWith("/deployment/server-store")) return dependencies[name] ?? { serverStoreConfigured: () => true }; assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}
const sessionPath = "../app/api/v1/playback/sessions/[id]/";

test("community intro reads are owned-session scoped and validate duration before calling the provider", async () => {
  const id = "session_" + "a".repeat(32);
  let user = null, session = null;
  let fallback;
  let prepared;
  let seriesDefault;
  const failures = [];
  const saved = [], background = [];
  let community = { status: "no-data" };
  const calls = [];
  const route = compile(sessionPath + "community-intro/route.ts", {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/playback/session-repository": { SupabasePlaybackSessionRepository: class { async get(key, owner) { calls.push([key, owner]); return session; } } },
    "@/modules/playback/theintrodb": { theIntroDbEpisode },
    "@/modules/playback/series-intro-default": { readSeriesIntroDefault: async () => seriesDefault, seriesIntroForRuntime },
    "@/modules/playback/introdb-app": { INTRODB_APP_PROVIDER: "introdb-app", lookupIntroDbApp: async (episode, duration) => { calls.push([{ ...episode }, duration]); return community; } },
    "@/modules/tvdb/client": { TvdbClient: class { async getSeriesImdbId(series) { assert.equal(series, 364412); return "tt4406178"; } } },
    "@/modules/playback/fingerprinted-intro": { fingerprintedIntro: async (ownedSession, duration) => {
      assert.equal(ownedSession, session);
      assert.equal(duration, 3415000);
      return fallback;
    } },
    "@/modules/playback/prepared-episode-intro": {
      readPreparedEpisodeIntro: async (itemId, sourceId, accountScope, duration) => {
        assert.equal(itemId, session.itemId);
        assert.equal(sourceId, session.sourceId);
        assert.equal(accountScope, session.plan.sourcePreparation.accountScope);
        assert.equal(duration, 3415000);
        return prepared;
      },
      savePreparedEpisodeIntro: async (...args) => saved.push(args),
    },
    "@/modules/observability/request-lifetime": { currentRequestLifetime: () => ({ waitUntil: promise => background.push(promise) }) },
    "@/modules/observability/report-failure": { reportFailure: async report => failures.push(report) },
  });
  const invoke = (duration = "3415000", key = id) => route.GET(new Request(`https://novi.test/marker?durationMs=${duration}`), { params: Promise.resolve({ id: key }) });
  assert.equal((await invoke()).status, 401);
  user = { id: "viewer" };
  assert.equal((await invoke("Infinity")).status, 400);
  assert.equal((await invoke("3415000", "bad")).status, 400);
  assert.equal((await invoke()).status, 404);
  assert.deepEqual(calls, [[id, "viewer"]]);
  session = { itemId: "item_series_tvdb_364412_s1_e4", state: "playing",
    sourceId: "source_torbox_99_2", plan: { sourcePreparation: { accountScope: "a".repeat(64) } } };
  const result = await invoke();
  assert.deepEqual(await result.json(), { status: "no-data" });
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(calls.at(-1), [{ series: 364412, imdbId: "tt4406178", season: 1, episode: 4 }, 3415000]);
  fallback = { startSeconds: 5, endSeconds: 95, durationSeconds: 3415 };
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: fallback });
  const approximateIntro = { ...fallback, endSeconds: 93 };
  community = { status: "version-mismatch" };
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: fallback });
  fallback = undefined;
  assert.deepEqual(await (await invoke()).json(), { status: "version-mismatch" });
  prepared = { intro: approximateIntro, approximate: true };
  fallback = { ...approximateIntro, endSeconds: 95 };
  const priorCalls = calls.length;
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: fallback });
  assert.equal(calls.length, priorCalls + 1, "prepared lookup avoids provider egress");
  prepared = undefined;
  fallback = undefined;
  community = { status: "unavailable", reason: "http", httpStatus: 429, retryAfterSeconds: 60 };
  assert.deepEqual(await (await invoke()).json(), { status: "unavailable" });
  assert.equal(failures[0].code, "introdb.rate_limited");
  assert.equal(failures[0].detail.httpStatus, 429);
  assert.equal(failures[0].detail.provider, "introdb-app");
  assert.equal(failures[0].detail.retryAfterSeconds, 60);
  community = { ...community, fromCache: true };
  assert.deepEqual(await (await invoke()).json(), { status: "unavailable" });
  assert.equal(failures.length, 1);
  fallback = { startSeconds: 5, endSeconds: 95, durationSeconds: 3415 };
  const beforeVerified = calls.length;
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: fallback });
  assert.equal(calls.length, beforeVerified + 1, "audio-verified markers also avoid another provider request");
  fallback = undefined;
  const reference = { ...approximateIntro, allowApproximation: false };
  community = { status: "matched", intro: approximateIntro, reference };
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: approximateIntro });
  assert.equal(background.length, 1);
  await Promise.all(background);
  assert.deepEqual(saved, [[session.itemId, session.sourceId, session.plan.sourcePreparation.accountScope, reference]]);
  seriesDefault = { startSeconds: 5.125, endSeconds: 99.304 };
  session.itemId = "item_series_tvdb_364412_s20_e1";
  prepared = { intro: approximateIntro };
  const beforeSeries = calls.length;
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: { ...seriesDefault, durationSeconds: 3415 } });
  assert.equal(calls.length, beforeSeries + 1, "future episodes with a series default avoid provider egress");
  fallback = { startSeconds: 7, endSeconds: 96, durationSeconds: 3415 };
  assert.deepEqual(await (await invoke()).json(), { status: "matched", intro: fallback });
  session = { itemId: "item_movie_tvdb_364412", state: "playing" };
  assert.deepEqual(await (await invoke()).json(), { status: "no-data" });
  assert.deepEqual(calls.at(-1), [id, "viewer"]);
});
function fixture(path, overrides = {}) {
  const state = { user: { id: "viewer" }, session: { id: "session_one", deviceId: "device_one", sourceId: "source_one", itemId: "item_one", tokenRevision: 2, state: "opening", plan: { signature: "torbox-direct:session_one", video: {}, audio: {}, renditions: [], maxBitRate: 10 } }, source: { provider: "torbox", provider_key: "1:2" }, failAt: null, ...overrides };
  const calls = [];
  const operation = async (stage, result) => { calls.push(stage); if (state.failAt === stage) throw state.error; return result; };
  const repository = class {
    get() { return operation("get", state.session); }
    heartbeat() { return operation("heartbeat", state.session); }
    transition() { return operation("transition", state.session); }
    rotateToken() { return operation("rotate", state.session); }
  };
  const authClient = {};
  const dependencies = {
    "@/modules/playback/direct-renewal": { claimDirectRenewal: () => operation("renewal", state.renewal ?? { state: "allowed", retryAfterSeconds: 0 }) },
    "@/modules/playback/cloud-session-store": { PlaybackStorageError },
    "@/modules/media-sources/cloud-store": { SourceStorageError, sourceRecord: () => operation("source", state.source) },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => state.user, createSupabaseServerClient: async () => authClient },
    "@/modules/playback/session-repository": { SupabasePlaybackSessionRepository: repository, InvalidSessionTransitionError: InvalidTransition },
    "@/modules/playback/prepared-episode-intro": { retryNextEpisodeIntroInBackground() {} },
    "@/modules/playback/next-episode-preparation": { prepareAfterPlaybackStarts: (_session, readProfile) => {
      calls.push("prepare"); state.readProfile = readProfile;
    } },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async (userId, client) => {
      assert.equal(userId, state.user.id);
      assert.equal(client, authClient);
      return { preset: "balanced" };
    } },
    "@/modules/library/quality": quality,
    "@/modules/domain/ids": { sessionId: value => value },
    "@/modules/torbox/client": { TorBoxClientError: ProviderError, assertBrowserSafeTorBoxUrl() {} },
    "@/modules/torbox/stream-guard": { TorBoxStreamGuardError: ProviderError, getGuardedTorBoxSource: (_torrent, _file, options) => { state.deliveryOptions=options; return operation(options?.providerStreaming ? "provider-hls" : "provider", { url: new URL("https://example.test/file") }); } },
    "@/modules/playback/client-diagnostics": { validatePlaybackDiagnostics: () => state.events ?? [] },
    "@/modules/playback/source-success": { recordSourceSuccess: () => operation("success-evidence", null) },
    "@/modules/observability/activity-repository": { SupabaseActivityRepository: class { appendDiagnostics() { return operation("activity", 1); } } },
    "@/modules/observability/cloud-store": { ActivityStorageError, cloudActivityEnabled: () => true },
  };
  return { route: compile(sessionPath + path, dependencies), calls, state };
}

test("the start route schedules preparation only after a successful owned playback transition", async () => {
  const f = fixture("start/route.ts"); f.state.session.state = "playing";
  assert.equal((await invoke(f)).status, 200);
  assert.deepEqual(f.calls, ["transition", "prepare"]);
  assert.deepEqual(await f.state.readProfile(), { preset: "balanced" });
  const missing = fixture("start/route.ts", { session: null });
  assert.equal((await invoke(missing)).status, 404);
  assert.deepEqual(missing.calls, ["transition"]);
  const signedOut = fixture("start/route.ts", { user: null });
  assert.equal((await invoke(signedOut)).status, 401);
  assert.deepEqual(signedOut.calls, []);
});
function invoke(f, method = "POST", body) {
  return f.route[method](new Request("https://novi.test/playback?token=signed", { method, ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) }), { params: Promise.resolve({ id: "session_one", rendition: "source", file: "index.m3u8" }) });
}
async function unavailable(response, code = "playback_storage_unavailable") {
  assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(response.headers.get("content-type"), "application/problem+json");
  const body = await response.json(); assert.equal(body.type, `https://novi.local/problems/${code}`);
  assert.doesNotMatch(JSON.stringify(body), /SDK|secret|signed\.example/);
}

test("diagnostic uploads use activity authority and fail safely without local count queries", async () => {
  const body = { events: [{ event: "waiting" }] };
  const success = fixture("diagnostics/route.ts");
  assert.equal((await invoke(success, "POST", body)).status, 204);
  assert.ok(success.calls.includes("activity"));
  const error = new ActivityStorageError(); error.message = secret;
  const failure = fixture("diagnostics/route.ts", { failAt: "activity", error });
  const response = await invoke(failure, "POST", body);
  assert.equal(response.status, 503); assert.match(response.headers.get("cache-control"), /no-store/);
  assert.doesNotMatch(await response.text(), /SDK|secret|signed\.example/);
  const signedOut = fixture("diagnostics/route.ts", { user: null });
  assert.equal((await invoke(signedOut, "POST", body)).status, 401);
  assert.equal(signedOut.calls.length, 0);
  const foreign = fixture("diagnostics/route.ts", { session: null });
  assert.equal((await invoke(foreign, "POST", body)).status, 404);
  assert.ok(!foreign.calls.includes("activity"));
});

test("source promotion is optional and remains behind session ownership",async()=>{
 const events=[{event:"source-success",detail:{}}];
 const success=fixture("diagnostics/route.ts",{events});
 assert.equal((await invoke(success,"POST",{events})).status,204);assert.ok(success.calls.includes("success-evidence"));
 const unavailable=fixture("diagnostics/route.ts",{events,failAt:"success-evidence",error:Error("temporary storage failure")});
 assert.equal((await invoke(unavailable,"POST",{events})).status,204);
 const foreign=fixture("diagnostics/route.ts",{events,session:null});
 assert.equal((await invoke(foreign,"POST",{events})).status,404);assert.equal(foreign.calls.includes("success-evidence"),false);
});

test("cloud activity administration retains administrator authorization and sanitized outage responses", async () => {
  const state = { user: null, admin: false, error: null }; let calls = 0;
  const route = compile("../app/api/v1/admin/activity/route.ts", {
    "@/modules/accounts/roles": { isAdmin: () => state.admin },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => state.user },
    "@/modules/observability/cloud-store": { ActivityStorageError, cloudActivityEnabled: () => true },
    "@/modules/observability/activity-repository": { SupabaseActivityRepository: class { async list() { calls++; if (state.error) throw state.error; return []; } } },
  });
  const request = () => new Request("https://novi.test/api/v1/admin/activity");
  assert.equal((await route.GET(request())).status, 401);
  state.user = { id: "viewer" }; assert.equal((await route.GET(request())).status, 403); assert.equal(calls, 0);
  state.admin = true; assert.equal((await route.GET(request())).status, 200);
  state.error = new ActivityStorageError(); state.error.message = secret;
  const response = await route.GET(request()); assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control"), /no-store/); assert.doesNotMatch(await response.text(), /SDK|secret|signed\.example/);
});

test("session management fails safely on cloud reads and mutations", async () => {
  for (const [path, method, stage, body] of [
    ["route.ts", "PUT", "heartbeat", { sequence: 1, positionSeconds: 0, paused: false }],
    ["route.ts", "DELETE", "get"], ["route.ts", "DELETE", "transition"],
    ["start/route.ts", "POST", "transition"],
    ["direct-url/route.ts", "POST", "get"], ["diagnostics/route.ts", "POST", "get", { events: [] }],
  ]) {
    const error = new PlaybackStorageError(); error.message = secret;
    const f = fixture(path, { failAt: stage, error }); await unavailable(await invoke(f, method, body));
    assert.ok(!f.calls.includes("issue") && !f.calls.includes("provider"), `${path} must not issue access during an outage`);
  }
});

test("heartbeat validation rejects overflow before persistence and requires authentication", async () => {
  for (const body of ['{"sequence":1,"positionSeconds":1e309,"paused":false}', "null", { sequence: 0, positionSeconds: 0, paused: false }]) {
    const f = fixture("route.ts"); assert.equal((await invoke(f, "PUT", body)).status, 400); assert.deepEqual(f.calls, []);
  }
  assert.equal((await invoke(fixture("route.ts", { user: null }), "PUT", {})).status, 401);
});

function playbackInfoFixture(failAt, options = {}) {
  const calls = [];
  const error = new PlaybackStorageError(); error.message = secret;
  const operation = async (stage, value) => { calls.push(stage); if (stage === failAt) throw error; return value; };
  const source = { id: "source_one", provider: options.provider ?? "torbox", container: "mp4", streams: [] };
  const dependencies = {};
  const path = "../app/api/v1/items/[itemId]/playback-info/route.ts";
  for (const match of readFileSync(new URL(path, import.meta.url), "utf8").matchAll(/from "([^"]+)"/g)) dependencies[match[1]] = {};
  Object.assign(dependencies, {
    "@/modules/playback/cloud-session-store": { PlaybackStorageError },
    "@/modules/deployment/server-store": { serverStoreConfigured: () => true },
    "@/modules/acquisition/direct-format": { directFormatAllowed, videoCodecHint },
    "@/modules/acquisition/release-language": { mayStartInAnotherLanguage },
    "@/modules/acquisition/version-success": { playbackDeviceKey: async () => "c".repeat(64) },
    "@/modules/acquisition/version-store": { versionAccountScope: async () => null },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => ({ id: "viewer" }) },
    "@/modules/domain/ids": { itemId: value => value },
    "@/modules/devices/registration": { getDevice: () => operation("device", { id: "device_one", profile: options.profile ?? { id: "profile_one" } }) },
    "@/modules/media-items/repository": { SupabaseLibraryItemRepository: class { get() { return operation("item", { id: "item_one", kind: options.kind, preferredTitle: options.title ?? "Example" }); } } },
    "@/modules/playback/intro-markers": introMarkers,
    "@/modules/playback/credits-markers": creditsMarkers,
    "@/modules/media-sources/default-manager": { createDefaultMediaSourceManager: () => ({ resolve: () => operation("sources", [source]) }) },
    "@/modules/media-sources/cloud-store": { cloudSourcesEnabled: () => true, SourceStorageError, sourceRecord: () => operation("source", { provider_key: options.providerKey ?? "1:2" }), updateSourceProbe: () => operation("save-probe", null), probeStreamRecords: () => [] },
    "@/modules/library/quality": quality,
    "@/modules/torbox/client": { TorBoxClientError: ProviderError, TorBoxClient: class { supportsWebStreaming() { return operation("plan", options.pro === true); } }, assertBrowserSafeTorBoxUrl() {} },
    "@/modules/torbox/stream-guard": { TorBoxStreamGuardError: ProviderError, getGuardedTorBoxSource: (_torrent, _file, delivery) => { calls.push("guard:" + (delivery?.kind ?? "torrent")); if (delivery?.audio !== undefined) calls.push("audio:" + delivery.audio); if (delivery?.providerStreaming && options.failConversion) return Promise.reject(new ProviderError("conversion failed")); return operation(delivery?.providerStreaming ? "provider-hls" : "provider", { ...(delivery?.verifyProviderOutput && options.providerOutput ? {providerOutput:options.providerOutput} : {}), ...(delivery?.providerStreaming ? options.streamAudio : {}), fileName: options.fileName, url: new URL(delivery?.providerStreaming ? "https://flux.tb-cdn.io/stream/playlist.m3u8?token=fixture" : "https://example.test/file"), expiresAt: Date.now() + 100000 }); } },
    "@/modules/playback/mp4-layout": { isFirefoxBrowser, isMp4Name, probeMp4Layout: async (key, url) => { calls.push(`layout:${key}:${new URL(url).host}`); return options.layout ?? "index-first"; } },
    "@/modules/playback/manual-source": { savedManualSourceAllowed: async (item, ref) => { calls.push(`saved-check:${item}:${ref.id}:${ref.fileId}`); if (options.savedManual instanceof Error) throw options.savedManual; return options.savedManual ?? true; } },
    "@/modules/playback/session-repository": { SupabasePlaybackSessionRepository: class { create(input) { calls.push("plan-audio:" + input.plan.providerAudioIndex); return operation("create", { tokenRevision: 1 }); } transition() { return operation("transition", {}); } } },
  });
  Object.assign(dependencies, {
    "@/modules/deployment/capabilities": deploymentCapabilities,
    "@/modules/profiles/dynamic-range": { dynamicRangeHint: name => /HDR|DV/.test(name) ? "hdr10" : "sdr", dynamicRangeFromProbe: () => "sdr", acceptsDynamicRange: () => true },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async () => ({ hdrPreference: "auto", releaseLanguage: options.releaseLanguage }) },
  });
  return { calls, invoke: (body = {}) => compile(path, dependencies, { NOVI_EPISODE_INTROS: options.reviewedIntros, NOVI_EPISODE_CREDITS: options.reviewedCredits }).POST(new Request("https://novi.test/info", { method: "POST", headers: options.userAgent ? { "user-agent": options.userAgent } : {}, body: JSON.stringify({ deviceId: "device_one", ...body }) }), { params: Promise.resolve({ itemId: options.itemId ?? "item_one" }) }) };
}

test("reviewed intro delivery identifies the exact episode file and timeline", async () => {
  const marker = { startSeconds: 15, endSeconds: 40, durationSeconds: 1200 };
  const options = { deployment: "cloud", kind: "episode", noDatabase: true, fileName: "Episode.mp4",
    reviewedIntros: JSON.stringify([{ itemId: "item_one", sourceId: "source_one", ...marker }]),
    profile: { id: "profile_one", directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } };
  const direct = playbackInfoFixture(null, options);
  const response = await direct.invoke();
  assert.equal(response.status, 201);
  assert.deepEqual((await response.json()).episodeMarkers, { intro: marker });
  assert.equal(direct.calls.includes("probe"), false);

  const other = await playbackInfoFixture(null, { ...options, reviewedIntros: options.reviewedIntros.replace("source_one", "other_source") }).invoke();
  assert.equal(other.status, 201);
  assert.equal((await other.json()).episodeMarkers, undefined);

  const converted = await playbackInfoFixture(null, { ...options, fileName: "Episode.mkv", pro: true }).invoke();
  assert.equal(converted.status, 201);
  assert.equal((await converted.json()).episodeMarkers, undefined);

  const conversionMarker = { startSeconds: 18, endSeconds: 43, durationSeconds: 1202 };
  const reviewedIntros = JSON.stringify([...JSON.parse(options.reviewedIntros), { itemId: "item_one", sourceId: "source_one", timeline: "torbox-provider", ...conversionMarker }]);
  const reviewedConversion = await playbackInfoFixture(null, { ...options, fileName: "Episode.mkv", pro: true, reviewedIntros }).invoke();
  assert.equal(reviewedConversion.status, 201);
  assert.deepEqual((await reviewedConversion.json()).episodeMarkers, { intro: conversionMarker });
});

test("a reviewed final credits marker is returned only for its selected delivery", async () => {
  const credits = { startSeconds: 1100, durationSeconds: 1200 };
  const reviewedCredits = JSON.stringify([{ itemId: "item_one", sourceId: "source_one", timeline: "torbox-provider", ...credits }]);
  const options = { deployment: "cloud", kind: "episode", noDatabase: true, reviewedCredits, pro: true,
    profile: { id: "profile_one", directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } };
  const converted = await playbackInfoFixture(null, { ...options, fileName: "Episode.mkv" }).invoke();
  const original = await playbackInfoFixture(null, { ...options, fileName: "Episode.mp4" }).invoke();
  assert.equal(converted.status, 201);
  assert.equal(original.status, 201);
  assert.deepEqual((await converted.json()).episodeMarkers, { credits });
  assert.equal((await original.json()).episodeMarkers, undefined);
});

test("playback creation catches device and session outages, with no local identity writes in cloud mode", async () => {
  for (const stage of ["device", "create", "transition"]) {
    const f = playbackInfoFixture(stage); await unavailable(await f.invoke());
    if (stage === "device") assert.ok(!f.calls.includes("provider"));
  }
  const f = playbackInfoFixture(null); assert.equal((await f.invoke()).status, 201); assert.ok(f.calls.includes("create"));
});

test("manual playback attempts the selected TorBox stream without changing automatic format gates", async () => {
 const options = { pro: true, fileName: "Film.2160p.UHD.x265.10bit.HDR.mkv", profile: { id: "profile_one", maxWidth: 1920, maxHeight: 1080, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"] }] } };
 const manual = playbackInfoFixture(null, options);
 const response = await manual.invoke({ manualPlayback: true, sourceId: "source_one" });
 assert.equal(response.status, 201, await response.clone().text());
 assert.equal((await response.json()).providerStreaming, true);
 assert.ok(manual.calls.includes("provider-hls")); assert.ok(!manual.calls.includes("probe"));
 const automatic = playbackInfoFixture(null, options);
 assert.equal((await automatic.invoke({ sourceId: "source_one" })).status, 409);
 assert.ok(!automatic.calls.includes("provider-hls"));
 const original = playbackInfoFixture(null, { ...options, pro: false });
 const raw = await original.invoke({ manualPlayback: true, sourceId: "source_one" });
 assert.equal(raw.status, 201); assert.equal((await raw.json()).providerStreaming, false);
 assert.ok(!original.calls.includes("provider-hls"));
 const forced = playbackInfoFixture(null, options);
 assert.equal((await forced.invoke({ manualPlayback: true, sourceId: "source_one", providerStreaming: true })).status, 201);
 assert.equal((await playbackInfoFixture(null).invoke({ manualPlayback: true })).status, 400);
 assert.equal((await playbackInfoFixture(null).invoke({ manualPlayback: "yes", sourceId: "source_one" })).status, 400);
 assert.equal((await playbackInfoFixture(null, options).invoke({ manualPlayback: true, sourceId: "not-this-items-source" })).status, 409);
});

test("manual playback of a file that is not a saved version keeps the normal guards", async () => {
 const options = { pro: true, fileName: "Film.2160p.UHD.x265.10bit.HDR.mkv", profile: { id: "profile_one", maxWidth: 1920, maxHeight: 1080, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"] }] } };
 const claimed = playbackInfoFixture(null, { ...options, savedManual: false });
 assert.equal((await claimed.invoke({ manualPlayback: true, sourceId: "source_one", providerStreaming: true })).status, 409, "the HDR guard applies");
 assert.ok(claimed.calls.includes("saved-check:item_one:1:2"));
 assert.ok(!claimed.calls.includes("provider-hls"));
 const outage = await playbackInfoFixture(null, { ...options, savedManual: new Error("down") }).invoke({ manualPlayback: true, sourceId: "source_one" });
 assert.equal(outage.status, 503);
 assert.match((await outage.json()).type, /saved_version_unavailable$/);
 const automatic = playbackInfoFixture(null, options);
 await automatic.invoke({ sourceId: "source_one" });
 assert.ok(!automatic.calls.some(call => call.startsWith("saved-check")), "only manual requests are checked");
});

test("direct session creation refuses known codecs outside the current device profile without opening a worker",async()=>{
 const f=playbackInfoFixture(null,{fileName:"Example.1080p.x265.mp4",profile:{id:"profile_one",directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]}});
 const response=await f.invoke({delivery:"torbox-direct"});
 assert.equal(response.status,409);assert.equal((await response.json()).type,"https://novi.local/problems/direct_source_incompatible");
 assert.ok(!f.calls.includes("create"));assert.ok(!f.calls.includes("open"));assert.ok(!f.calls.includes("probe"));
});

test("direct playback exposes a filename codec hint for device-local frame-drop learning",async()=>{
 const f=playbackInfoFixture(null,{fileName:"Example.1080p.x264.mp4",profile:{id:"profile_one",directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]}});
 const response=await f.invoke({delivery:"torbox-direct"});
 assert.equal(response.status,201);const body=await response.json();assert.equal(body.videoCodecHint,"h264");
 assert.deepEqual(body.sourceVideo,{label:"1080p",width:null,height:null,basis:"name"},"file resolution comes from the TorBox file, not the decoded stream");
 assert.equal(f.calls.includes("probe"),false);
});

function deviceFixture(path, overrides = {}) {
  class DeviceRevokedError extends Error { status = 403; code = "device_revoked"; }
  const state = { user: { id: "trusted_viewer" }, admin: false, error: null, ...overrides };
  const calls = [];
  const operation = async (kind, owner, value) => { calls.push([kind, owner]); if (state.error === "revoked") throw new DeviceRevokedError("This playback device was revoked. Register a new device."); if (state.error) throw state.error; return value; };
  const route = compile("../app/api/v1/" + path, {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => state.user },
    "@/modules/accounts/roles": { isAdmin: () => state.admin },
    "@/modules/playback/cloud-session-store": { PlaybackStorageError },
    "@/modules/deployment/server-store": { serverStoreConfigured: () => state.configured !== false },
    "@/modules/devices/registration": { DeviceRevokedError, listDevices: (owner) => operation("list", owner, [{ id: "device_one", name: "Phone", userId: "private_owner", profile: { private: true }, capabilityHash: "hash" }]), registerDevice: (owner) => operation("register", owner, { id: "device_one" }), revokeDevice: (owner) => operation("revoke", owner, undefined) },
    "@/modules/playback/session-repository": { SupabasePlaybackSessionRepository: class { listRecent(limit) { assert.equal(limit, 200); return operation("sessions", "admin", [{ id: "session_one", state: "playing", plan: { private: true }, userId: "private_owner", tokenRevision: 9 }]); } } },
    "@/modules/domain/ids": { deviceId: value => value },
    "@/modules/network/connections": { currentOriginKind: () => "public", loadConnectionSettings: async () => ({}) },
    "@/modules/observability/metrics": { incrementMetric() {} },
  });
  return { state, calls, invoke: (method = "GET") => route[method](new Request("https://novi.test/devices", { method, ...(method === "POST" ? { body: JSON.stringify({ name: "Phone", userId: "attacker" }) } : {}) }), { params: Promise.resolve({ deviceId: "device_one" }) }) };
}

test("device routes use the authenticated owner and report cloud failures without provider detail", async () => {
  for (const [path, method, kind] of [["devices/route.ts", "GET", "list"], ["devices/register/route.ts", "POST", "register"], ["devices/[deviceId]/route.ts", "DELETE", "revoke"]]) {
    const f = deviceFixture(path); const response = await f.invoke(method); assert.ok(response.ok); assert.deepEqual(f.calls, [[kind, "trusted_viewer"]]);
    if (method === "GET") assert.deepEqual(await response.json(), { devices: [{ id: "device_one", name: "Phone", capabilityHash: "hash" }] });
    const error = new PlaybackStorageError(); error.message = secret;
    await unavailable(await deviceFixture(path, { error }).invoke(method));
    const signedOut = deviceFixture(path, { user: null }); assert.equal((await signedOut.invoke(method)).status, 401); assert.deepEqual(signedOut.calls, []);
  }
  const revoked = await deviceFixture("devices/register/route.ts", { error: "revoked" }).invoke("POST");
  assert.equal(revoked.status, 403); assert.match((await revoked.json()).type, /device_revoked$/);
});

test("admin session listing requires an administrator and returns only the documented summary", async () => {
  const path = "admin/playback/sessions/route.ts";
  for (const state of [{ user: null }, { admin: false }]) {
    const f = deviceFixture(path, state); assert.equal((await f.invoke()).status, state.user === null ? 401 : 403); assert.deepEqual(f.calls, []);
  }
  const f = deviceFixture(path, { admin: true }); assert.deepEqual(await (await f.invoke()).json(), { sessions: [{ id: "session_one", state: "playing" }] });
  const error = new PlaybackStorageError(); error.message = secret; await unavailable(await deviceFixture(path, { admin: true, error }).invoke());
  // Hosted: no local database, sessions come from Supabase (Settings > Diagnostics > Logs).
  const hosted = deviceFixture(path, { admin: true, noDatabase: true }); assert.deepEqual(await (await hosted.invoke()).json(), { sessions: [{ id: "session_one", state: "playing" }] });
  assert.equal((await deviceFixture(path, { admin: true, noDatabase: true, configured: false }).invoke()).status, 503, "without a server store the route is unavailable");
});


test("direct renewal fails safely when its authoritative source store is unavailable", async () => {
  const error = new SourceStorageError(); error.message = secret;
  const f = fixture("direct-url/route.ts", { failAt: "source", error });
  await unavailable(await invoke(f), error.code); assert.deepEqual(f.calls, ["get", "source"]);
});


test("cloud device and direct-session lifecycle APIs work without a SQLite binding", async () => {
  for (const [path, method, body, status] of [
    ["route.ts", "PUT", { sequence: 1, positionSeconds: 85, paused: false }, 200],
    ["route.ts", "DELETE", undefined, 204], ["start/route.ts", "POST", undefined, 200],
    ["direct-url/route.ts", "POST", undefined, 200],
    ["diagnostics/route.ts", "POST", { events: [] }, 204],
  ]) {
    const f = fixture(path, { noDatabase: true });
    assert.equal((await invoke(f, method, body)).status, status, path);
    const error = new PlaybackStorageError(); error.message = secret;
    const stage = path === "route.ts" && method === "PUT" ? "heartbeat" : path === "start/route.ts" ? "transition" : "get";
    await unavailable(await invoke(fixture(path, { noDatabase: true, failAt: stage, error }), method, body));
  }
  for (const [path, method] of [["devices/route.ts", "GET"], ["devices/register/route.ts", "POST"], ["devices/[deviceId]/route.ts", "DELETE"]]) {
    const f = deviceFixture(path, { noDatabase: true }); assert.ok((await f.invoke(method)).ok);
    assert.equal(f.calls[0][1], "trusted_viewer");
  }
  const direct = playbackInfoFixture(null, { noDatabase: true });
  assert.equal((await direct.invoke()).status, 201); assert.ok(direct.calls.includes("create"));
  const fallback = playbackInfoFixture(null, { noDatabase: true });
  const response = await fallback.invoke({ delivery: "novi" });
  assert.equal(response.status, 409, "Novi never relays or converts media"); assert.match((await response.json()).type, /cloud_feature_unsupported$/);
  assert.ok(!fallback.calls.includes("create") && !fallback.calls.includes("provider"));
});


test("resumed direct playback starts without worker probes or conversion even without SQLite", async () => {
  for (const stage of ["open", "probe", "release", "save-probe", "compatibility"]) {
    const f = playbackInfoFixture(stage, { noDatabase: true, compatible: false });
    const response = await f.invoke({ resumeSource: true, sourceId: "source_one", startPositionSeconds: 123 });
    assert.equal(response.status, 201, await response.clone().text());
    assert.ok(f.calls.includes("create"));
    assert.ok(!f.calls.includes(stage), stage);
  }
});


test("explicit cloud deployment rejects Novi/local delivery even with a stale D1 binding", async () => {
  for (const noDatabase of [true, false]) {
    for (const options of [{ provider: "local" }, { provider: "r2" }, { delivery: "novi" }]) {
      const f = playbackInfoFixture(null, { deployment: "cloud", noDatabase, ...options });
      const response = await f.invoke(options.delivery ? { delivery: options.delivery } : {});
      assert.equal(response.status, 409);
      assert.match((await response.json()).type, /cloud_feature_unsupported$/);
      assert.ok(!f.calls.some(call => ["provider", "open", "probe", "create", "save-probe"].includes(call)));
    }
    const f = playbackInfoFixture(null, { deployment: "cloud", noDatabase });
    assert.equal((await f.invoke({ delivery: "torbox-direct" })).status, 201);
    assert.ok(!f.calls.includes("open") && !f.calls.includes("probe"));
  }
});


test("renewal admission failures never fetch provider links and preserve retry instructions", async () => {
  for (const [renewal, status] of [[{ state: "limited", retryAfterSeconds: 10 }, 429], [{ state: "unavailable", retryAfterSeconds: 0 }, 409]]) {
    const f = fixture("direct-url/route.ts", { renewal }); const response = await invoke(f);
    assert.equal(response.status, status); assert.ok(!f.calls.includes("provider"));
    if (status === 429) assert.equal(response.headers.get("retry-after"), "10");
  }
  const f = fixture("direct-url/route.ts", { failAt: "renewal", error: new PlaybackStorageError() });
  await unavailable(await invoke(f)); assert.ok(!f.calls.includes("provider"));
});

test("Pro MKV playback uses provider HLS without opening the local worker or losing session ownership", async () => {
  const f = playbackInfoFixture(null, { deployment: "cloud", pro: true, fileName: "Pokemon.S05E12.mkv", profile: { id: "profile_one", directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } });
  const response = await f.invoke({ delivery: "torbox-direct" });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.delivery, "torbox-direct");
  assert.match(body.streamUrl, /playlist\.m3u8/);
  assert.equal(body.videoCodecHint, null);
  for (const stage of ["provider-hls", "create", "transition"]) assert.ok(f.calls.includes(stage));
  for (const stage of ["open", "probe"]) assert.ok(!f.calls.includes(stage));
});

test("direct URL renewal preserves provider HLS rather than reverting to raw MKV", async () => {
  const f = fixture("direct-url/route.ts");
  f.state.session.plan.protocol = "hls-ts";
  f.state.session.plan.providerOutputVerified = true;
  const response = await invoke(f);
  assert.equal(response.status, 200);
  assert.ok(f.calls.includes("provider-hls"));
  assert.ok(!f.calls.includes("provider"));
  assert.equal(f.state.deliveryOptions.verifyProviderOutput,true);
});


test("known SDR HEVC uses verified provider output without a local worker; verification fails closed", async () => {
  const options = {pro:true, fileName:"Example.1080p.x265.mp4", profile:{id:"profile_one",maxWidth:1920,maxHeight:1080,directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"],audioCodecs:["aac"]}]}, providerOutput:{videoCodec:"h264",audioCodec:"aac",inputVideoCodec:"hevc",width:1920,height:1040}};
  const f = playbackInfoFixture(null, options); const response = await f.invoke({delivery:"torbox-direct"});
  assert.equal(response.status,201); const value = await response.json();
  assert.equal(value.method,"video-transcode");assert.equal(value.providerStreaming,true);assert.equal(value.videoCodecHint,null);
  assert.deepEqual(value.sourceVideo,{label:"1080p",width:1920,height:1040,basis:"probe"});
  assert.equal(f.calls.includes("provider-hls"),true);assert.equal(f.calls.includes("open"),false);
  const missing = playbackInfoFixture(null,{...options,providerOutput:undefined});
  assert.equal((await missing.invoke()).status,503);assert.equal(missing.calls.includes("create"),false);
  assert.equal((await playbackInfoFixture(null,options).invoke({providerStreaming:"yes"})).status,400);
  assert.equal((await playbackInfoFixture(null,{...options,fileName:"Example.HDR.x265.mp4"}).invoke({providerStreaming:true})).status,409);
  assert.equal((await playbackInfoFixture(null,{...options,providerOutput:{...options.providerOutput,width:3840}}).invoke()).status,409);
});

test("web download sources reach the guard as web sources, including TorBox conversion", async () => {
  const direct = playbackInfoFixture(null, { deployment: "cloud", providerKey: "web:5:0", fileName: "Clip.mp4", profile: { id: "profile_one", directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } });
  assert.equal((await direct.invoke({ delivery: "torbox-direct" })).status, 201);
  assert.ok(direct.calls.includes("guard:web"));
  assert.ok(!direct.calls.includes("guard:torrent"));
  const incompatible = playbackInfoFixture(null, { deployment: "cloud", pro: true, providerKey: "web:5:0", fileName: "Clip.mkv", profile: { id: "profile_one", directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } });
  const response = await incompatible.invoke({ delivery: "torbox-direct" });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).providerStreaming, true);
  assert.ok(incompatible.calls.includes("provider-hls"));
  assert.ok(!incompatible.calls.includes("guard:torrent"), "the converted stream is requested as a web source");
});

test("direct URL renewal keeps a web source's kind", async () => {
  const f = fixture("direct-url/route.ts", { source: { provider: "torbox", provider_key: "web:5:0" } });
  assert.equal((await invoke(f)).status, 200);
  assert.equal(f.state.deliveryOptions.kind, "web");
});

const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0";
const browserProfile = { id: "profile_one", maxWidth: 1920, maxHeight: 1080, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"] }] };

test("Firefox plays an MP4 with its index at the end through TorBox's converted stream", async () => {
  const f = playbackInfoFixture(null, { deployment: "cloud", pro: true, userAgent: FIREFOX, layout: "index-last", fileName: "Movie.2008.1080p.mp4", profile: browserProfile });
  const response = await f.invoke({ delivery: "torbox-direct" });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.providerStreaming, true); assert.match(body.streamUrl, /playlist.m3u8/); assert.equal(body.slowStart, undefined);
  assert.ok(f.calls.includes("layout:torrent:1:2:example.test"), "the original file's first bytes are checked");
  assert.ok(f.calls.includes("provider-hls"));
});

test("only Firefox sessions on MP4 originals pay for the layout check", async () => {
  for (const options of [{ userAgent: EDGE }, { userAgent: undefined }, { userAgent: FIREFOX, fileName: "Movie.2008.1080p.mkv", pro: true }, { userAgent: FIREFOX, layout: "index-first" }]) {
    const f = playbackInfoFixture(null, { deployment: "cloud", pro: true, fileName: "Movie.2008.1080p.mp4", profile: browserProfile, ...options });
    const response = await f.invoke({ delivery: "torbox-direct" });
    assert.equal(response.status, 201, JSON.stringify(options));
    const body = await response.json();
    assert.equal(body.slowStart, undefined, JSON.stringify(options));
    if (options.userAgent !== FIREFOX || options.fileName?.endsWith(".mkv")) assert.equal(f.calls.some(call => call.startsWith("layout:")), false, JSON.stringify(options));
    if (options.layout === "index-first") assert.equal(body.providerStreaming, false, "a well-laid-out file keeps the original");
  }
  const explicit = playbackInfoFixture(null, { deployment: "cloud", pro: true, userAgent: FIREFOX, layout: "index-last", fileName: "Movie.mp4", profile: browserProfile });
  await explicit.invoke({ delivery: "torbox-direct", providerStreaming: true });
  assert.equal(explicit.calls.some(call => call.startsWith("layout:")), false, "an already-converted request needs no check");
});

test("without TorBox Pro, or if conversion fails, Firefox keeps the original and is told it starts slowly", async () => {
  for (const options of [{ pro: false }, { pro: true, failConversion: true }]) {
    const f = playbackInfoFixture(null, { deployment: "cloud", userAgent: FIREFOX, layout: "index-last", fileName: "Movie.2008.1080p.mp4", profile: browserProfile, ...options });
    const response = await f.invoke({ delivery: "torbox-direct" });
    assert.equal(response.status, 201, JSON.stringify(options));
    const body = await response.json();
    assert.equal(body.providerStreaming, false); assert.equal(body.streamUrl, "https://example.test/file"); assert.equal(body.slowStart, "firefox-index-last");
  }
});

test("an English preference reaches TorBox, is kept for renewals and skips mixed copies without English", async () => {
  const options = { pro: true, itemId: "item_series_tvdb_388589_s2_e7", releaseLanguage: "english", fileName: "Lioness.S02E07.1080p.DUAL.x264.mkv", profile: browserProfile, streamAudio: { audioIndex: 1 } };
  const picked = playbackInfoFixture(null, options);
  assert.equal((await picked.invoke()).status, 201);
  assert.ok(picked.calls.includes("audio:english")); assert.ok(picked.calls.includes("plan-audio:1"));
  for (const changed of [{ releaseLanguage: "any" }, { itemId: "item_custom_web_5_0" }]) {
    const f = playbackInfoFixture(null, { ...options, ...changed, streamAudio: undefined });
    assert.equal((await f.invoke()).status, 201);
    assert.ok(!f.calls.includes("audio:english"), JSON.stringify(changed));
  }
  const streamAudio = { englishAudioMissing: true };
  const missing = playbackInfoFixture(null, { ...options, streamAudio });
  const refused = await missing.invoke();
  assert.equal(refused.status, 409); assert.match((await refused.json()).type, /direct_source_incompatible$/);
  assert.ok(!missing.calls.includes("create"));
  assert.equal((await playbackInfoFixture(null, { ...options, streamAudio, fileName: "Squid.Game.S01E01.1080p.x264.mkv" }).invoke()).status, 201, "a foreign show's ordinary copy still plays");
  assert.equal((await playbackInfoFixture(null, { ...options, streamAudio }).invoke({ manualPlayback: true, sourceId: "source_one" })).status, 201, "a version chosen by hand still plays");
});

test("a mixed-language original plays through TorBox's stream, or as it is when that fails", async () => {
  const options = { pro: true, itemId: "item_movie_tvdb_7", releaseLanguage: "english", fileName: "Movie.2020.MULTI.1080p.mp4", profile: browserProfile, streamAudio: { audioIndex: 1 } };
  assert.equal((await (await playbackInfoFixture(null, options).invoke()).json()).providerStreaming, true);
  for (const changed of [{ fileName: "Movie.2020.1080p.mp4" }, { pro: false }, { failConversion: true }]) {
    const response = await playbackInfoFixture(null, { ...options, ...changed }).invoke();
    assert.equal(response.status, 201);
    assert.equal((await response.json()).providerStreaming, false, JSON.stringify(changed));
  }
});

test("direct URL renewal asks for the same audio track", async () => {
  const f = fixture("direct-url/route.ts");
  f.state.session.plan.protocol = "hls-ts";
  f.state.session.plan.providerAudioIndex = 0;
  assert.equal((await invoke(f)).status, 200);
  assert.equal(f.state.deliveryOptions.audio, 0);
});
