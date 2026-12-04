import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";
import { supabaseFixture } from "./fixtures/supabase.mjs";
import assert from "node:assert/strict";
import test from "node:test";

test("streaming preferences are account-scoped and choose existing TorBox copies by runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-hdr-api-"));
  const database = createLocalD1(join(root, "state.sqlite"));
  const oldBindings = globalThis.__NOVI_RUNTIME_BINDINGS__;
  const keys = ["NOVI_CONFIG_ENCRYPTION_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "NOVI_OWNER_EMAIL", "NOVI_SERVER_ID", "NOVI_AUTH_DISABLED_FOR_TESTS", "TORBOX_API_KEY", "NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE", "NOVI_MEDIA_WORKER_URL", "NOVI_MEDIA_WORKER_TOKEN", "NOVI_PLAYBACK_TOKEN_SECRET"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]])); const originalFetch = globalThis.fetch;
  delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  Object.assign(process.env, { NOVI_CONFIG_ENCRYPTION_KEY: "fixture-configuration-key-at-least-32-characters", SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-public-key", SUPABASE_SECRET_KEY: "fixture-secret-key", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_SERVER_ID: "server-one", TORBOX_API_KEY: "fixture-torbox-key", NOVI_PLAYBACK_TOKEN_SECRET: "fixture-playback-secret-".repeat(3) });
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const users = new Map(ids.map(id => [id, { id, email: id===ids[0]?"owner@example.com":`${id}@example.com`, app_metadata: { novi_access: true, novi_server_id: "server-one" }, user_metadata: { display_name: "Member" }, email_confirmed_at: "2026-10-14", aud: "authenticated", created_at: "2026-10-14" }]));
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = id => `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: id, email: users.get(id).email, app_metadata: users.get(id).app_metadata, user_metadata: users.get(id).user_metadata, aud: "authenticated", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.${Buffer.alloc(32).toString("base64url")}`;
  const session = id => ({ access_token: token(id), refresh_token: id, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: users.get(id) });
  const release = (id, size, quality = "1080p") => ({ id, name: `Example.2020.${quality}.H264.AAC`, size, download_finished: true, files: [{ id: 1, name: `Example.2020.${quality}.mp4`, size, mimetype: "video/mp4" }] });
  let workerCalls = 0, linkCalls = 0, credentialLinks = false, linkFailure = false, resumeProbeMode = null;
  delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
  let releases = [release(1, 8.9e9), release(2, 1e9)]; let creates = 0;
  const savedSettings = new Map(); const activity = [];
  // The catalog, media sources and saved versions run on the real migrations.
  const supabase = await supabaseFixture({ url: "https://fixture.supabase.co", serverId: "server-one" });
  const catalogPath = /^\/rest\/v1\/(rpc\/)?novi_(catalog_|media_|upsert_catalog|upsert_sources|replace_catalog|stale_catalog|save_playback_versions|restore_playback_versions|record_playback_version|playback_version)/;
  globalThis.fetch = async (input, options = {}) => {
    const target = new URL(String(input?.url ?? input));
    if (target.origin === "https://fixture.supabase.co" && catalogPath.test(target.pathname)) {
      const original = new Request(input, options); const headers = new Headers(original.headers);
      headers.set("apikey", supabase.secretKey); headers.set("authorization", `Bearer ${supabase.secretKey}`);
      return supabase.handle(new Request(original, { headers }));
    }
    // Server settings: a tiny in-memory stand-in for the configuration table and its write RPC.
    const settingsUrl = String(input?.url ?? input);
    if (settingsUrl.startsWith("https://fixture.supabase.co/rest/v1/novi_server_configuration")) {
      const wanted = new URL(settingsUrl).searchParams.get("key")?.match(/^in\.\((.*)\)$/)?.[1].split(",").map(key => key.replace(/^"|"$/g, ""));
      return Response.json([...savedSettings].filter(([key]) => !wanted || wanted.includes(key)).map(([key, value]) => ({ key, value, updated_at: "2026-12-04T00:00:00Z" })));
    }
    if (settingsUrl === "https://fixture.supabase.co/rest/v1/rpc/novi_append_activity") { activity.push(JSON.parse(options.body ?? await input.text()).p_record); return Response.json(null); }
    if (settingsUrl === "https://fixture.supabase.co/rest/v1/rpc/novi_write_server_configuration") {
      const body = JSON.parse(options.body ?? await input.text());
      for (const [key, value] of Object.entries(body.p_values)) savedSettings.set(key, value);
      for (const key of body.p_removed_keys) savedSettings.delete(key);
      return new Response(null, { status: 204 });
    }
    const url = String(input);
    if (url === "https://fixture.supabase.co/auth/v1/user") {
      const bearer = new Headers(options.headers).get("authorization").replace(/^Bearer /i, "");
      const id = JSON.parse(Buffer.from(bearer.split(".")[1], "base64url")).sub;
      if (options.method === "PUT") { const update = JSON.parse(options.body); users.get(id).user_metadata = { ...users.get(id).user_metadata, ...update.data }; }
      return Response.json(users.get(id));
    }
    if (url.includes("/auth/v1/token?grant_type=refresh_token")) return Response.json(session(JSON.parse(options.body).refresh_token));
    if (url.includes("api.torbox.app") && url.includes("/torrents/mylist")) return Response.json(releases.length ? { success: true, data: releases } : { success: false, detail: "No torrents found for this user." });
    if (url.includes("/torrents/requestdl")) { if (linkFailure) return Response.json({ success:false, error:"DATABASE_ERROR", detail:"fixture-torbox-key" }, { status:500, headers:{ "retry-after":"56" } }); linkCalls++; return Response.json({ success: true, data: credentialLinks ? `https://nexus-296.snam.tb-cdn.io/dld/${new URL(url).searchParams.get("torrent_id")}?token=fixture-torbox-key` : `https://stream.example/file/${new URL(url).searchParams.get("torrent_id")}?signature=${linkCalls}` }); }
    if (url === "http://127.0.0.1:13991/v1/background/wake") {
      const hint = JSON.parse(options.body);
      assert.deepEqual(Object.keys(hint), ["kind"]);
      assert.ok(["all", "tasks", "acquisitions"].includes(hint.kind));
      return Response.json({ accepted: true }, { status: 202 });
    }
    if (url.startsWith("http://127.0.0.1:13991")) { workerCalls++;
      if (url.endsWith("/sources/open")) return Response.json({ handleId: `handle_${JSON.parse(options.body).providerKey.split(":")[0]}` });
      if (url.endsWith("/transcodes")) { const payload = JSON.parse(options.body); return Response.json({ id: `transcode_${payload.signature.slice(0,32)}`, signature: payload.signature, state: "running" }); }
      if (url.endsWith("/probes") && resumeProbeMode) return Response.json({format:resumeProbeMode === "container" ? "matroska" : "mov,mp4,m4a,3gp,3g2,mj2",duration:3600,bitRate:4e6,streams:[{index:0,codecType:"video",codecName:"h264",codecTag:"avc1",width:1280,height:720,colorTransfer:"bt709",default:true}, {index:1,codecType:"audio",codecName:resumeProbeMode === "audio-conversion" ? "dts" : "aac",channels:resumeProbeMode === "surround" ? 6 : 2,sampleRate:48000,default:true}]});
      if (url.endsWith("/probes")) { const id = JSON.parse(options.body).handleId; return Response.json({ format: "mp4", duration: 3600, bitRate: 4e6, streams: [{ index: 0, codecType: "video", codecName: "hevc", width: 1920, height: 1080, colorTransfer: ["handle_20", "handle_22", "handle_30"].includes(id) ? "smpte2084" : "bt709" }] }); }
      return new Response(null, { status: 204 });
    }
    if (url.includes("/torrents/createtorrent")) { creates++; throw new Error("Unexpected download"); }
    throw new Error("Fixture has no indexer cache results");
  };
  try {
    const { default: worker } = await import("../dist/server/index.js?streaming-profiles");
    const request = (id, path, method = "GET", body, storedSession) => worker.fetch(new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...(id ? { cookie: `sb-fixture-auth-token=base64-${storedSession ?? encode(session(id))}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), { DB: database, ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal((await request(null, "/api/v1/profiles/streaming")).status, 401);
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming")).json()).profile, { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" });
    const body = { tvdbId: 1, title: "Example", year: "2020", mediaType: "movie", scope: "title", query: "Example 2020", runtimeMinutes: 60, phase: "torbox" };
    const existing = await request(ids[0], "/api/v1/acquisition/watch", "POST", body);
    assert.equal(existing.status, 200); assert.match((await existing.json()).streamHref, /\/watch\/2\/1/);
    users.get(ids[0]).user_metadata.novi_streaming_profile={preset:"720p",gbPerHour:1.5,hdrPreference:"sdr"};
    assert.deepEqual((await (await request(ids[0],"/api/v1/profiles/streaming")).json()).profile,{preset:"compact",gbPerHour:1.5,hdrPreference:"sdr",releaseLanguage:"english"});
    delete users.get(ids[0]).user_metadata.novi_streaming_profile;
    const definitions=await (await request(ids[1],"/api/v1/profiles/search")).json();
    assert.deepEqual(definitions.profiles.map(row=>row.id),["compact","balanced","cinema"]);
    assert.equal(definitions.users,undefined);assert.equal(definitions.assignments,undefined);
    assert.equal((await request(ids[1],"/api/v1/profiles/search","PUT",{profileId:"balanced",quality:100,efficientSize:0})).status,403);
    assert.equal((await request(ids[0],"/api/v1/profiles/search","PATCH",{userId:ids[1],profileId:"cinema"})).status,410);
    const bulk = { profiles: [{ profileId: "compact", quality: 40, efficientSize: 95 }, { profileId: "balanced", quality: 75, efficientSize: 65 }] };
    assert.equal((await request(ids[1], "/api/v1/profiles/search", "PUT", bulk)).status, 403);
    const bulkSaved = await request(ids[0], "/api/v1/profiles/search", "PUT", bulk);
    assert.equal(bulkSaved.status, 200);
    const bulkProfiles = (await bulkSaved.json()).profiles;
    assert.equal(bulkProfiles.find(profile => profile.id === "compact").quality, 40);
    assert.equal(bulkProfiles.find(profile => profile.id === "balanced").efficientSize, 65);
    assert.equal(bulkProfiles.find(profile => profile.id === "cinema").quality, 95);
    for (const invalid of [
      [{ profileId: "compact", quality: 10, efficientSize: 10 }, { profileId: "missing", quality: 50, efficientSize: 50 }],
      [{ profileId: "compact", quality: 10, efficientSize: 10 }, { profileId: "balanced", quality: 101, efficientSize: 50 }],
      [{ profileId: "compact", quality: 10, efficientSize: 10 }, { profileId: "compact", quality: 50, efficientSize: 50 }],
      []
    ]) {
      const rejected = await request(ids[0], "/api/v1/profiles/search", "PUT", { profiles: invalid });
      assert.ok([400, 404].includes(rejected.status));
      assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/search")).json()).profiles, bulkProfiles);
    }
    assert.equal((await request(ids[0], "/api/v1/profiles/search", "PUT", { profiles: [{ profileId: "compact", quality: 45, efficientSize: 90 }, { profileId: "balanced", quality: 70, efficientSize: 60 }] })).status, 200);
    releases=[release(70,1e9),release(71,8e9,"2160p")];
    assert.equal((await request(ids[0],"/api/v1/profiles/search","PUT",{profileId:"balanced",quality:100,efficientSize:0})).status,200);
    assert.equal((await (await request(ids[1],"/api/v1/profiles/streaming")).json()).presets.find(profile=>profile.id==="balanced").quality,100);
    assert.equal((await (await request(ids[0], "/api/v1/admin/playback/settings")).json()).settings.preferConservativeFormats, true);
    assert.equal((await request(ids[0], "/api/v1/admin/playback/settings", "PATCH", { preferConservativeFormats: false })).status, 200);
    assert.equal((await (await request(ids[0], "/api/v1/admin/playback/settings")).json()).settings.preferConservativeFormats, false);
    assert.match((await (await request(ids[1],"/api/v1/acquisition/watch","POST",body)).json()).streamHref,/\/watch\/71\/1/);
    assert.equal((await request(ids[0],"/api/v1/profiles/search","PUT",{profileId:"balanced",quality:0,efficientSize:100})).status,200);
    assert.match((await (await request(ids[1],"/api/v1/acquisition/watch","POST",body)).json()).streamHref,/\/watch\/70\/1/);
    assert.equal((await request(ids[0],"/api/v1/profiles/search","PUT",{profileId:"balanced",quality:70,efficientSize:60})).status,200);
    const otherDeviceSession = encode(session(ids[0]));
    const saved = await request(ids[0], "/api/v1/profiles/streaming", "PUT", { preset: "cinema", gbPerHour: 4, userId: ids[1], qualityWeights: {quality:0,efficientSize:100} });
    assert.equal(saved.status, 200); assert.match(saved.headers.get("set-cookie"), /sb-fixture-auth-token/);
    assert.equal(users.get(ids[0]).user_metadata.display_name, "Member");
    assert.equal(users.get(ids[0]).user_metadata.novi_streaming_profile.qualityWeights,undefined);
    assert.equal(users.get(ids[1]).user_metadata.novi_streaming_profile, undefined);
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming")).json()).profile, { preset: "cinema", gbPerHour: 4, hdrPreference: "auto", releaseLanguage: "english" });
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming", "GET", undefined, otherDeviceSession)).json()).profile, { preset: "cinema", gbPerHour: 4, hdrPreference: "auto", releaseLanguage: "english" });
    assert.deepEqual((await (await request(ids[1], "/api/v1/profiles/streaming")).json()).profile, { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" });
    releases = [release(2, 1e9), release(3, 4e9, "2160p")];
    assert.match((await (await request(ids[0], "/api/v1/acquisition/watch", "POST", body)).json()).streamHref, /\/watch\/3\/1/);
    assert.match((await (await request(ids[1], "/api/v1/acquisition/watch", "POST", body)).json()).streamHref, /\/watch\/2\/1/);
    releases = [release(4, 2e9)];
    const fallback = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, phase: "acquire" });
    assert.equal(fallback.status, 200); assert.match((await fallback.json()).streamHref, /\/watch\/4\/1/); assert.equal(creates, 0);
    releases = [release(5, 40e9)];
    releases[0].files.push({ id: 2, name: "Example.2020.1080p.sample.mp4", size: 0.5e9, mimetype: "video/mp4" }, { id: 3, name: "Example.2020.1080p.trailer.mp4", size: 1e9, mimetype: "video/mp4" }, { id: 4, name: "Example.2020.soundtrack.m4a", size: 1e9, mimetype: "audio/mp4" });
    const feature = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, phase: "acquire" });
    assert.equal(feature.status, 200); assert.match((await feature.json()).streamHref, /\/watch\/5\/1/);
    const polled = await request(ids[1], "/api/v1/acquisition/watch?title=Example&year=2020&mediaType=movie&jobId=5&runtimeMinutes=60");
    assert.equal(polled.status, 200); assert.match((await polled.json()).streamHref, /\/watch\/5\/1/);
    releases = [release(57, 2e9)];
    releases[0].files.push({ id: 2, name: "Example.2020.1080p.sample.mp4", size: 1e7, mimetype: "video/mp4" });
    const sampleFallback = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, excludedSources: ["/watch/57/1"] });
    assert.equal(sampleFallback.status, 202);
    assert.equal((await sampleFallback.json()).streamHref, undefined);
    releases.push(release(58, 1e9));
    const excludedFeature = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, excludedSources: ["/watch/57/1"] });
    assert.equal(excludedFeature.status, 200);
    assert.match((await excludedFeature.json()).streamHref, /\/watch\/58\/1/);
    releases = [release(6, 2e9)]; releases[0].name = "Example.2020.1080p.HEVC"; releases[0].files[0].name = "Example.2020.1080p.HEVC.mkv";
    const compatibleFallback = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, phase: "acquire", preferCompatible: true });
    assert.equal(compatibleFallback.status, 200); assert.match((await compatibleFallback.json()).streamHref, /\/watch\/6\/1\?delivery=hls/); assert.equal(creates, 0);
    assert.equal((await request(ids[0], "/api/v1/profiles/streaming", "PUT", { preset: "balanced", gbPerHour: 0 })).status, 400);
    assert.equal((await request(null, "/api/v1/profiles/display-name", "PUT", { displayName: "Guest" })).status, 401);
    for (const displayName of ["", "   ", "x".repeat(61), "Name\nOther"]) assert.equal((await request(ids[0], "/api/v1/profiles/display-name", "PUT", { displayName })).status, 400);
    assert.equal((await request(ids[0], "/api/v1/profiles/display-name", "PUT", { displayName: "Other", expectedUserId: ids[1] })).status, 409);
    const nameChange = await request(ids[0], "/api/v1/profiles/display-name", "PUT", { displayName: "  New display name  ", expectedUserId: ids[0], userId: ids[1], role: "owner" });
    assert.equal(nameChange.status, 200); assert.match(nameChange.headers.get("set-cookie"), /sb-fixture-auth-token/);
    assert.deepEqual(await nameChange.json(), { userId: ids[0], displayName: "New display name" });
    assert.equal(users.get(ids[0]).user_metadata.display_name, "New display name");
    assert.equal(users.get(ids[0]).user_metadata.novi_streaming_profile.preset, "cinema");
    assert.equal(users.get(ids[1]).user_metadata.display_name, "Member");
    assert.equal(users.get(ids[0]).user_metadata.role, undefined);
    assert.equal((await (await request(ids[0], "/api/v1/auth/session")).json()).user.displayName, "New display name");
    const preferencesPage = await request(ids[1], "/account/settings");
    assert.equal(preferencesPage.status, 200); assert.match(await preferencesPage.text(), /User Settings/);

    const hdrProfile = { preset: "cinema", gbPerHour: 4, hdrPreference: "hdr", releaseLanguage: "english" };
    assert.equal((await request(ids[0], "/api/v1/profiles/streaming", "PUT", hdrProfile)).status, 200);
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming")).json()).profile, hdrProfile);
    assert.equal(users.get(ids[1]).user_metadata.novi_streaming_profile, undefined);
    assert.equal((await request(ids[0], "/api/v1/profiles/streaming", "PUT", { ...hdrProfile, hdrPreference: "bad" })).status, 400);

    globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
    Object.assign(process.env, { NOVI_MEDIA_WORKER_URL: "http://127.0.0.1:13991", NOVI_MEDIA_WORKER_TOKEN: "fixture" });
    const hdrDevice = "device_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", sdrDevice = "device_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    for (const [id, deviceId, hdr] of [[ids[0], hdrDevice, true], [ids[1], sdrDevice, false]]) {
      const registered = await request(id, "/api/v1/devices/register", "POST", { id: deviceId, name: "Browser", client: "Fixture", clientVersion: "1", profile: { supportsHdr10: hdr, maxWidth: 3840, maxHeight: 2160, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264", "hevc"], audioCodecs: ["aac"], conditions: [] }] } });
      assert.equal(registered.status, 201, await registered.clone().text());
    }
    releases = [release(20, 4e9, "2160p"), release(21, 1e9)]; releases[0].name += ".HDR10"; releases[0].files[0].name = "Example.2020.2160p.HDR10.mp4";
    assert.equal((await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: hdrDevice })).status, 403);
    const sdrChoice = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: sdrDevice });
    assert.equal(sdrChoice.status, 200, await sdrChoice.clone().text()); assert.match((await sdrChoice.json()).streamHref, /\/watch\/21\/1/);
    const hdrChoice = await request(ids[0], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: hdrDevice });
    assert.equal(hdrChoice.status, 200, await hdrChoice.clone().text()); assert.match((await hdrChoice.json()).streamHref, /\/watch\/20\/1/);
    const sdrRecovery = await request(ids[0], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: hdrDevice, preferSdr: true, phase: "acquire" });
    assert.equal(sdrRecovery.status, 200); assert.match((await sdrRecovery.json()).streamHref, /\/watch\/21\/1/);
    const polledSdr = await request(ids[0], `/api/v1/acquisition/watch?title=Example&year=2020&mediaType=movie&jobId=20&deviceId=${hdrDevice}&preferSdr=1`);
    assert.match((await polledSdr.json()).streamHref, /\/watch\/21\/1/);
    assert.equal((await request(ids[0], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: hdrDevice, preferSdr: "true" })).status, 400);
    assert.equal((await request(ids[0], "/api/v1/acquisition/watch?title=Example&preferSdr=anything")).status, 400);
    assert.equal(users.get(ids[0]).user_metadata.novi_streaming_profile.hdrPreference, "hdr");
    const resolvedHdr = await request(ids[0], "/api/v1/playback/resolve", "POST", { href: "/watch/20/1?tvdbId=1&mediaType=movie&name=Example&year=2020" });
    assert.equal((await resolvedHdr.json()).sourceId, "source_torbox_20_1");
    const resolvedSdr = await request(ids[0], "/api/v1/playback/resolve", "POST", { href: "/watch/21/1?tvdbId=1&mediaType=movie&name=Example&year=2020" });
    const resolved = await resolvedSdr.json();
    assert.equal(resolved.sourceId, "source_torbox_21_1");
    assert.equal((await request(null, `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { deviceId:hdrDevice })).status, 401);
    assert.equal((await request(ids[1], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { deviceId:hdrDevice })).status, 403);
    assert.equal((await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { deviceId:hdrDevice, delivery:"invalid" })).status, 400);
    const workerBefore = workerCalls;
    const directResponse = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { deviceId: hdrDevice, sourceId: resolved.sourceId, startPositionSeconds: 123 });
    assert.equal(directResponse.status, 201, await directResponse.clone().text());
    const direct = await directResponse.json();
    assert.equal(direct.delivery, "torbox-direct"); assert.equal(direct.state, "ready");
    assert.match(direct.streamUrl, /^https:\/\/stream.example\/file\/21/);
    assert.equal(direct.masterPlaylistUrl, null); assert.deepEqual(direct.qualityOptions, ["auto", "original"]);
    assert.equal(workerCalls, workerBefore, "direct playback must not open the media worker");
    assert.equal(JSON.stringify(direct).includes("fixture-torbox-key"), false);
    assert.equal(directResponse.headers.get("cache-control"), "private, no-store");
    const directPath = `/api/v1/playback/sessions/${direct.playSessionId}`;
    assert.equal((await request(ids[0], directPath, "PUT", { sequence:1, positionSeconds:123, paused:true })).status, 200);
    assert.equal((await request(ids[0], directPath, "PUT", { sequence:2, positionSeconds:133, paused:false })).status, 200);
    assert.equal((await request(ids[0], directPath, "PUT", { sequence:3, positionSeconds:95, paused:true })).status, 200);
    assert.equal((await database.prepare("SELECT position_seconds AS position FROM playback_sessions WHERE id = ?").bind(direct.playSessionId).first()).position, 95);
    assert.equal((await request(null, `${directPath}/direct-url`, "POST")).status, 401);
    assert.equal((await request(ids[1], `${directPath}/direct-url`, "POST")).status, 404);
    const refreshed = await request(ids[0], `${directPath}/direct-url`, "POST");
    assert.equal(refreshed.status, 200, await refreshed.clone().text());
    assert.notEqual((await refreshed.json()).streamUrl, direct.streamUrl);
    assert.equal((await request(ids[0], `${directPath}/direct-url`, "POST")).status, 429);
    await supabase.pg.query("UPDATE novi_media_sources SET available = false WHERE id = $1", [resolved.sourceId]);
    assert.equal((await request(ids[0], `${directPath}/direct-url`, "POST")).status, 409);
    await supabase.pg.query("UPDATE novi_media_sources SET available = true WHERE id = $1", [resolved.sourceId]);
    assert.equal((await request(ids[0], directPath, "DELETE")).status, 204);
    assert.equal((await request(ids[0], `${directPath}/direct-url`, "POST")).status, 409);
    assert.equal(workerCalls, workerBefore);
    await request(ids[0], "/api/v1/subtitles/english?title=Example&mediaType=movie&tvdbId=1&torrentId=21&fileId=1&delivery=direct");
    assert.equal(workerCalls, workerBefore, "direct subtitles must not extract tracks from remote video");
    const outageSession = await (await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { deviceId:hdrDevice, sourceId:resolved.sourceId })).json();
    linkFailure = true;
    for (const path of [
      `/api/v1/playback/sessions/${outageSession.playSessionId}/direct-url`,
      `/api/v1/items/${resolved.canonicalItemId}/playback-info`,
      `/api/v1/acquisition/watch?title=Example&year=2020&mediaType=movie&jobId=21&deviceId=${hdrDevice}`,
    ]) {
      const poll = path.includes("/acquisition/watch?");
      const failedLink = await request(ids[0], path, poll ? "GET" : "POST", poll ? undefined : { deviceId:hdrDevice, sourceId:resolved.sourceId });
      assert.equal(failedLink.status,503,await failedLink.clone().text());
      assert.equal(failedLink.headers.get("retry-after"),"56");
      const failure = await failedLink.json();
      assert.equal(failure.retryAfterSeconds,56); assert.equal(failure.type.endsWith("torbox_stream_temporarily_unavailable"),true);
      assert.equal(JSON.stringify(failure).includes("fixture-torbox-key"),false);
    }
    linkFailure = false;
    const recovered = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { deviceId:hdrDevice, sourceId:resolved.sourceId });
    assert.equal(recovered.status,201,await recovered.clone().text());
    credentialLinks = true;
    const credentialRequest = { deviceId:hdrDevice, sourceId:resolved.sourceId };
    // Renew the existing safe session; a new session now requests its own link
    // and would immediately reject this credential-bearing provider URL.
    const credentialSession = await recovered.json();
    const credentialPath = `/api/v1/playback/sessions/${credentialSession.playSessionId}`;
    const blocked = await request(ids[0], `${credentialPath}/direct-url`, "POST");
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).type.endsWith("torbox_direct_credential_required"), true);
    const blockedInitial = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", credentialRequest);
    assert.equal(blockedInitial.status, 409); assert.equal((await blockedInitial.text()).includes("fixture-torbox-key"), false);
    process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = "true";
    const approved = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", credentialRequest);
    assert.equal(approved.status, 201, await approved.clone().text());
    const approvedSession = await approved.json();
    assert.equal(new URL(approvedSession.streamUrl).searchParams.get("token"), "fixture-torbox-key");
    assert.equal(approvedSession.delivery, "torbox-direct");
    const approvedRenewal = await request(ids[0], `/api/v1/playback/sessions/${approvedSession.playSessionId}/direct-url`, "POST");
    assert.equal(approvedRenewal.status, 200, await approvedRenewal.clone().text());
    delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
    const privateFallback = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { ...credentialRequest, delivery:"novi", allowVideoStreamCopy:false, subtitleStreamIndex:"off" });
    assert.equal(privateFallback.status, 201, await privateFallback.clone().text());
    assert.equal((await privateFallback.text()).includes("fixture-torbox-key"), false);
    credentialLinks = false;
    const resolvedResume = await request(ids[0], "/api/v1/playback/resolve", "POST", { href:"/watch/21/1?tvdbId=1&mediaType=movie&name=Example&resumeSource=1&resumePosition=123" });
    assert.equal(resolvedResume.status,200,await resolvedResume.clone().text());
    const resumeProps = await resolvedResume.json();
    assert.equal(resumeProps.sourceId,resolved.sourceId);assert.equal(resumeProps.resumePositionSeconds,123);assert.equal(resumeProps.resumeSource,true);
    process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = "true";
    resumeProbeMode = "compatible";
    const resumeBody = { deviceId:hdrDevice, sourceId:resolved.sourceId, resumeSource:true, startPositionSeconds:123, subtitleStreamIndex:"off" };
    const checkedDirect = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", resumeBody);
    assert.equal(checkedDirect.status,201,await checkedDirect.clone().text());
    assert.equal((await checkedDirect.json()).delivery,"torbox-direct");
    resumeProbeMode = "surround";
    const checkedSurround = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", resumeBody);
    assert.equal(checkedSurround.status,201,await checkedSurround.clone().text());
    assert.equal((await checkedSurround.json()).delivery,"torbox-direct","stereo encoder policy must not reject supported AAC surround");
    resumeProbeMode = "container";
    const uncheckedContainer = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", resumeBody);
    assert.equal(uncheckedContainer.status,201,"direct resume defers actual compatibility to the device");
    resumeProbeMode = "audio-conversion";
    const uncheckedAudio = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", resumeBody);
    assert.equal(uncheckedAudio.status,201);
    assert.equal((await uncheckedAudio.json()).delivery,"torbox-direct");
    const torboxSettingsPath="/api/v1/admin/torbox/settings";
    assert.equal((await request(null,torboxSettingsPath)).status,401);
    assert.equal((await request(ids[1],torboxSettingsPath,"PUT",{directStreamingEnabled:false})).status,403);
    assert.equal((await (await request(ids[0],torboxSettingsPath)).json()).settings.directStreamingEnabled,true);
    const previewPath="/api/v1/acquisition/torbox/streams/21/1";
    assert.equal((await request(null,previewPath,"POST")).status,401);
    const directPreview=await request(ids[0],previewPath,"POST");
    assert.equal(directPreview.status,200,await directPreview.clone().text());
    assert.equal((await directPreview.json()).delivery,"torbox-direct");
    const ongoingDirect=await (await request(ids[0],`/api/v1/items/${resolved.canonicalItemId}/playback-info`,"POST",{deviceId:hdrDevice,sourceId:resolved.sourceId})).json();
    assert.equal((await request(ids[0],torboxSettingsPath,"PUT",{directStreamingEnabled:false})).status,200);
    assert.equal((await (await request(ids[0],torboxSettingsPath)).json()).settings.directStreamingEnabled,false);
    const offProps=await (await request(ids[0],"/api/v1/playback/resolve","POST",{href:"/watch/21/1?tvdbId=1&mediaType=movie&name=Example&resumeSource=1&resumePosition=123"})).json();
    assert.equal(offProps.torboxDirectStreamingEnabled,false);
    const forcedNovi=await request(ids[0],`/api/v1/items/${resolved.canonicalItemId}/playback-info`,"POST",{...resumeBody,delivery:"torbox-direct"});
    assert.equal(forcedNovi.status,201,await forcedNovi.clone().text());
    const routed=await forcedNovi.json();assert.equal(routed.delivery,"novi");assert.equal(routed.selectedSourceId,resolved.sourceId);
    assert.match(routed.streamUrl||routed.masterPlaylistUrl,/^\/api\/v1\/playback\/sessions\//);
    assert.equal((await database.prepare("SELECT position_seconds AS position FROM playback_sessions WHERE id=?").bind(routed.playSessionId).first()).position,123);
    const previewLinkCalls=linkCalls;
    const offPreview=await (await request(ids[0],previewPath,"POST")).json();
    assert.equal(offPreview.delivery,"novi");assert.equal(offPreview.streamUrl,previewPath);assert.equal(linkCalls,previewLinkCalls);
    assert.equal((await request(ids[0],`/api/v1/playback/sessions/${ongoingDirect.playSessionId}/direct-url`,"POST")).status,200,"existing direct sessions can renew after the default changes");
    const offReleases=releases;releases=[release(52,1e9)];
    const offAcquisition=await request(ids[0],"/api/v1/acquisition/watch","POST",{...body,phase:"acquire",directOnly:true,deviceId:hdrDevice});
    assert.equal((await offAcquisition.json()).streamHref,"/watch/52/1","Novi routing does not reject the file solely for direct audio incompatibility");
    releases=offReleases;
    assert.equal((await request(ids[0],torboxSettingsPath,"PUT",{directStreamingEnabled:true})).status,200);
    const onProps=await (await request(ids[0],"/api/v1/playback/resolve","POST",{href:"/watch/21/1?tvdbId=1&mediaType=movie&name=Example&resumeSource=1&resumePosition=123"})).json();
    assert.equal(onProps.torboxDirectStreamingEnabled,true);
    const beforeDirectSelection = releases;
    const directSelection = { ...body, phase:"acquire", directOnly:true, preferCompatible:true, deviceId:hdrDevice };
    assert.equal((await request(ids[0], "/api/v1/acquisition/watch", "POST", { ...directSelection, directOnly:"yes" })).status,400);
    assert.equal((await request(ids[0], "/api/v1/acquisition/watch", "POST", { ...directSelection, deviceId:undefined })).status,400);
    assert.equal((await request(ids[1], "/api/v1/acquisition/watch", "POST", directSelection)).status,403);
    releases = [release(23,1e9)];
    const beforeDirectProbeCalls = workerCalls;
    const uncheckedDirect = await request(ids[0], "/api/v1/acquisition/watch", "POST", directSelection);
    const directChoice = await uncheckedDirect.json();
    assert.equal(directChoice.state,"ready"); assert.equal(directChoice.streamHref,"/watch/23/1");
    assert.equal(workerCalls, beforeDirectProbeCalls, "direct acquisition must not call local probes");
    resumeProbeMode = "compatible";
    // Another selected source is also handed directly to the browser.
    releases = [release(24,1e9)];
    const selectedDirect = await request(ids[0], "/api/v1/acquisition/watch", "POST", directSelection);
    assert.equal(selectedDirect.status,200,await selectedDirect.clone().text());
    assert.equal((await selectedDirect.json()).streamHref,"/watch/24/1");
    const directPoll = await request(ids[0], `/api/v1/acquisition/watch?title=Example&year=2020&mediaType=movie&jobId=24&runtimeMinutes=60&deviceId=${hdrDevice}&directOnly=1&preferCompatible=1`);
    assert.equal((await directPoll.json()).streamHref,"/watch/24/1");
    releases = [{...release(25,1e9),name:"Film Collection (2018 - 2021)",files:[{id:29,name:"1. Other Movie (2021) 1080p.mp4",size:2e9,mimetype:"video/mp4"},{id:10,name:"2. Example (2020) 1080p.mp4",size:1e9,mimetype:"video/mp4"}]}];
    const moviePack = await request(ids[0],"/api/v1/acquisition/watch","POST",directSelection);
    assert.equal((await moviePack.json()).streamHref,"/watch/25/10","a collection must yield only the requested movie");
    const excludedMovie = new URLSearchParams({title:"Example",year:"2020",mediaType:"movie",jobId:"25",deviceId:hdrDevice,directOnly:"1",excludedSources:JSON.stringify(["/watch/25/10"])});
    assert.equal((await (await request(ids[0],`/api/v1/acquisition/watch?${excludedMovie}`)).json()).streamHref,undefined,"excluding the target cannot select another movie");
    releases[0].files.forEach(file=>{file.name=file.name.replace(".mp4",".mkv");file.mimetype="video/x-matroska";});
    const beforePackProbe=workerCalls;
    excludedMovie.delete("excludedSources");
    assert.equal((await (await request(ids[0],`/api/v1/acquisition/watch?${excludedMovie}`)).json()).streamHref,undefined);
    assert.equal(workerCalls,beforePackProbe,"known unsupported containers must not consume probe retries");
    resumeProbeMode = "audio-conversion";
    releases = beforeDirectSelection;
    const sameFileCompatible = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { ...resumeBody, delivery:"novi" });
    assert.equal(sameFileCompatible.status,201,await sameFileCompatible.clone().text());
    const sameFileSession = await sameFileCompatible.json();
    assert.equal(sameFileSession.selectedSourceId,resolved.sourceId);assert.equal(sameFileSession.method,"audio-transcode");
    assert.equal((await database.prepare("SELECT position_seconds AS position FROM playback_sessions WHERE id = ?").bind(sameFileSession.playSessionId).first()).position,123);
    resumeProbeMode = null;
    delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
    const pinned = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { delivery: "novi", deviceId: hdrDevice, sourceId: resolved.sourceId, allowVideoStreamCopy: false, startPositionSeconds: 123, subtitleStreamIndex: "off" });
    assert.equal(pinned.status, 201, await pinned.clone().text());
    const pinnedSession = await pinned.json();
    assert.equal(pinnedSession.selectedSourceId, "source_torbox_21_1"); assert.equal(pinnedSession.method, "video-transcode");
    assert.equal((await database.prepare("SELECT position_seconds AS position FROM playback_sessions WHERE id = ?").bind(pinnedSession.playSessionId).first()).position, 123);
    const hdrConversion = await request(ids[0], `/api/v1/items/${resolved.canonicalItemId}/playback-info`, "POST", { delivery: "novi", deviceId: hdrDevice, sourceId: "source_torbox_20_1", allowVideoStreamCopy: false, subtitleStreamIndex: "off" });
    assert.equal(hdrConversion.status, 409);
    assert.ok((await hdrConversion.json()).reasons.some(reason => reason.code === "hdr-conversion-unavailable"));
    releases = [release(22, 1e9), release(21, 1e9)];
    const mislabelled = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: sdrDevice });
    const rejection = await mislabelled.json(); assert.equal(rejection.state, "incompatible"); assert.equal(rejection.rejectedSource, "/watch/22/1");
    const diagnostic = activity.filter(record => record.eventType === "playback.source.incompatible" && record.deviceId === sdrDevice).at(-1);
    assert.equal(diagnostic.detail.format, "hdr10");
    assert.equal(diagnostic.detail.video.width, 1920);
    const retry = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, deviceId: sdrDevice, excludedSources: [rejection.rejectedSource] });
    assert.match((await retry.json()).streamHref, /\/watch\/21\/1/);

    releases = [release(30, 2e9), release(31, 1e9)];
    releases[0].name = "Example.S01.1080p.H264.AAC";
    releases[0].files = [{ id: 1, name: "Example.S01E01.1080p.mp4", size: 1e9, mimetype: "video/mp4" }, { id: 2, name: "Example.S01E02.1080p.mp4", size: 1e9, mimetype: "video/mp4" }];
    releases[1].name = "Example.S01E01.1080p.H264.AAC"; releases[1].files[0].name = "Example.S01E01.1080p.mp4";
    const episodeBody = { ...body, mediaType: "series", season: 1, episode: 1, query: "Example S01E01", deviceId: sdrDevice };
    const packRejected = await (await request(ids[1], "/api/v1/acquisition/watch", "POST", episodeBody)).json();
    assert.equal(packRejected.rejectedSource, "/watch/30/1");
    const episodeQuery = new URLSearchParams({ title: "Example", mediaType: "series", season: "1", episode: "1", jobId: "30", runtimeMinutes: "60", deviceId: sdrDevice, excludedSources: JSON.stringify([packRejected.rejectedSource]) });
    const packRetry = await (await request(ids[1], `/api/v1/acquisition/watch?${episodeQuery}`)).json();
    assert.match(packRetry.streamHref, /\/watch\/31\/1/);
    releases = [{ ...release(40, 1e9), files: [], download_finished: false, download_state: "downloading", progress: 0.1 }];
    const pending = await (await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, phase: "acquire", deviceId: sdrDevice })).json();
    assert.equal(pending.state, "preparing"); assert.equal(pending.jobId, "40");

    releases = [];
    const deleted = await request(ids[1], "/api/v1/acquisition/watch", "POST", body);
    assert.equal(deleted.status, 202); assert.equal((await deleted.json()).state, "missing");
    const missingJob = await request(ids[1], "/api/v1/acquisition/watch?title=Example&year=2020&mediaType=movie&jobId=6&runtimeMinutes=60");
    assert.equal(missingJob.status, 200); assert.equal((await missingJob.json()).state, "missing");
    const {assignSearchProfile}=await import("../modules/profiles/search-profiles.ts");
    await assignSearchProfile(database,ids[1],"compact");
    assert.equal((await (await request(ids[1],"/api/v1/profiles/streaming")).json()).profile.preset,"compact");
    assert.equal((await request(ids[1],"/api/v1/profiles/streaming","PUT",{preset:"balanced",gbPerHour:1,hdrPreference:"auto"})).status,200);
    assert.equal((await (await request(ids[1],"/api/v1/profiles/streaming")).json()).profile.preset,"balanced");
  } finally { await supabase.close(); database.close(); await rm(root, { recursive: true, force: true }); globalThis.__NOVI_RUNTIME_BINDINGS__ = oldBindings; globalThis.fetch = originalFetch; for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } }
});
