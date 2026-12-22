import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { readdir, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { Miniflare, Log, LogLevel } from "miniflare";
import { unstable_getMiniflareWorkerOptions } from "wrangler";
import { verifyCloudArtifact } from "./cloud-artifact.mjs";

// Built application in workerd, with fixture-only bindings and intercepted egress.
// No local server, D1, R2, hosted writes or real provider data.
const target = process.argv[2] ?? "preview";
if (!["preview", "production"].includes(target) || process.argv.length > 3) throw new Error("Usage: node scripts/test-cloud-runtime.mjs [preview|production]");
const config = await verifyCloudArtifact("dist-cloud", target);
const options = unstable_getMiniflareWorkerOptions("dist-cloud/server/wrangler.json");
const modules = [{ type: "ESModule", path: options.main }];
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else if (/\.(?:js|mjs)$/.test(entry.name) && path !== options.main) modules.push({ type: "ESModule", path });
  }
}
await collect(resolve("dist-cloud/server"));
const fixture = {
  ...config.vars, SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-public-key", SUPABASE_SECRET_KEY: "fixture-secret-key",
  NOVI_SERVER_ID: "preview-fixture", NOVI_PRODUCTION_SERVER_ID: "production-fixture", NOVI_PRODUCTION_SUPABASE_URL: "https://production.supabase.co",
  NOVI_PUBLIC_URL: "https://novi.test", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_CONFIG_ENCRYPTION_KEY: "fixture-encryption-key-32-characters", NOVI_PLAYBACK_TOKEN_SECRET: "fixture-playback-key-32-characters",
  NOVI_AUTH_DISABLED_FOR_TESTS: "1", // Cloud must ignore this, even in workerd.
};
if (target === "production") {
  fixture.NOVI_SERVER_ID = fixture.NOVI_PRODUCTION_SERVER_ID;
  fixture.NOVI_PRODUCTION_SUPABASE_URL = fixture.SUPABASE_URL;
}
const user = { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com", app_metadata: { novi_access: true, novi_server_id: fixture.NOVI_SERVER_ID }, user_metadata: {}, aud: "authenticated", created_at: "2026-10-24", email_confirmed_at: "2026-10-24" };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, email: user.email, app_metadata: user.app_metadata, aud: "authenticated", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.${Buffer.alloc(32).toString("base64url")}`;
const cookie = `sb-fixture-auth-token=base64-${encode({ access_token: token, refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user })}`;
let outbound = 0, outage = false;
async function start(overrides = {}, intercept) {
  return new Miniflare({
    ...options.workerOptions, modules, modulesRoot: resolve("dist-cloud/server"), bindings: { ...fixture, ...overrides },
    log: new Log(LogLevel.ERROR), cf: false, inspectorPort: undefined,
    outboundService: async request => {
      outbound++;
      const url = new URL(request.url);
      if (intercept) {
        const mocked = await intercept(request, url);
        if (mocked) return mocked;
      }
      if (url.origin === "https://api.github.com" && url.pathname === "/repos/ZabianGaming/Novi/releases") {
        assert.equal(request.method, "GET");
        assert.equal(request.headers.has("authorization"), false, "public release reads don't require a GitHub token");
        return Response.json([{ tag_name: "webos-v0.1.2", draft: false, prerelease: true,
          assets: [{ name: "org.novi.tv.standalone_0.1.2_all.ipk", state: "uploaded" }] }]);
      }
      assert.equal(url.origin, fixture.SUPABASE_URL, "Unexpected provider/local/media egress");
      if (outage) return new Response(null, { status: 503 });
      if (url.pathname === "/auth/v1/user") return Response.json(user);
      if (["/rest/v1/rpc/novi_list_search_profiles", "/rest/v1/rpc/novi_resolve_search_profile"].includes(url.pathname)) {
        assert.equal(request.method, "POST"); const args = await request.json(); assert.equal(args.p_server_id, fixture.NOVI_SERVER_ID);
        const profile = { id: "balanced", name: "Balanced", quality: 50, efficientSize: 50, version: 1, builtIn: true };
        return Response.json(url.pathname.endsWith("novi_list_search_profiles") ? [profile] : profile);
      }
      assert.equal(request.method, "GET", "Runtime smoke must not write hosted data");
      assert.equal(url.searchParams.get("server_id"), `eq.${fixture.NOVI_SERVER_ID}`);
      assert.ok(["/rest/v1/novi_server_configuration"].includes(url.pathname), "Unexpected storage read");
      return Response.json([]);
    },
  });
}
// Miniflare's loopback transport supplies its own Host. Use that same origin so
// the production Host consistency check remains enabled during this smoke test.
const dispatch = async (worker, url, init = {}) => { const input = new URL(url), local = new URL(await worker.ready); return worker.dispatchFetch(new URL(input.pathname + input.search, local), init); };
const measurements = [];
for (const cold of [true, false]) {
  const worker = await start();
  try {
    const at = performance.now(), before = outbound;
    const auth = await dispatch(worker, "https://novi.test/api/v1/auth/config");
    assert.equal(auth.status, 200, await auth.clone().text());
    const payload = await auth.json(); assert.equal(payload.configured, true); assert.equal(payload.publishableKey, fixture.SUPABASE_PUBLISHABLE_KEY);
    assert.ok(!JSON.stringify(payload).includes(fixture.SUPABASE_SECRET_KEY));
    const reads = outbound - before; assert.equal(reads, 1, "one cold configuration read");
    const login = await dispatch(worker, "https://novi.test/login");
    assert.equal(login.status, 200); const html = await login.text(); assert.match(html, /Welcome back/);
    const css = /href="([^"]+\.css(?:\?[^"]*)?)"/.exec(html)?.[1]; assert.ok(css, "SSR must reference its built stylesheet");
    const stylesheet = await dispatch(worker, new URL(css, fixture.NOVI_PUBLIC_URL).href); assert.equal(stylesheet.status, 200); assert.match(stylesheet.headers.get("content-type"), /css/); await stylesheet.arrayBuffer();
    const denied = await dispatch(worker, "https://novi.test/api/v1/profiles/streaming");
    assert.equal(denied.status, 401, "test auth bypass must remain disabled");
    const profile = await dispatch(worker, "https://novi.test/api/v1/profiles/streaming", { headers: { cookie } });
    assert.equal(profile.status, 200, await profile.clone().text()); assert.equal((await profile.json()).profile.preset, "balanced");
    // Archived local-library routes are simply absent.
    const archived = await dispatch(worker, "https://novi.test/api/v1/library/retention", { headers: { cookie } });
    assert.equal(archived.status, 404); await archived.arrayBuffer();
    // Invalid identity reaches the viewer handler without reading provider data.
    const savedVersions = await dispatch(worker, "https://novi.test/api/v1/library/saved-versions?mediaType=movie&tvdbId=0", { headers: { cookie } });
    assert.equal(savedVersions.status, 400, await savedVersions.clone().text());
    assert.equal((await savedVersions.json()).detail, "Choose a valid movie or episode.");
    const privateVersions = await dispatch(worker, "https://novi.test/api/v1/library/saved-versions?mediaType=movie&tvdbId=1");
    assert.equal(privateVersions.status, 401);
    const crossOrigin = await dispatch(worker, "https://novi.test/api/v1/auth/session", { method: "POST", headers: { origin: "https://foreign.test" } });
    assert.equal(crossOrigin.status, 403);
    for (const path of ["/tv", "/tv?view=watchlist", "/tv/title/movie/42", "/tv/app"]) {
      const tv = await dispatch(worker, `https://novi.test${path}`, { redirect: "manual" });
      assert.ok([302, 303, 307, 308].includes(tv.status), `TV pages require normal Novi authentication (received ${tv.status})`);
      assert.equal(new URL(tv.headers.get("location"), "https://novi.test").pathname, "/login");
      assert.match(tv.headers.get("cache-control"), /private.*no-store/);
      await tv.arrayBuffer();
    }
    const sharedTv = await dispatch(worker, "https://novi.test/tv/app", { headers: { cookie } });
    assert.equal(sharedTv.status, 200);
    const sharedHtml = await sharedTv.text();
    assert.match(sharedHtml, /hosted:true/);
    assert.match(sharedHtml, /data-view="playlists"/);
    assert.match(sharedHtml, /id="player-video"/);
    assert.doesNotMatch(sharedHtml, /_next\/static\/chunks|access_token|fixture-refresh/);
    for (const [name, content] of [["launcher.js", "X-Novi-TV-Account"], ["launcher.css", "nav-icon-active"], ["player.js", "createNoviPlayer"], ["pairing.js", "createNoviTvPairing"], ["pairing.css", "tv-pairing"]]) {
      const asset = await dispatch(worker, "https://novi.test/tv/assets/" + name);
      assert.equal(asset.status, 200);
      const body = await asset.text();
      assert.ok(body.includes(content), name + " is a plain shared asset: " + asset.headers.get("content-type") + " " + body.slice(0, 160));
      assert.equal(body, await readFile("installer/webos/standalone/" + name, "utf8"));
      const unchanged = await dispatch(worker, "https://novi.test/tv/assets/" + name, { headers: { "if-none-match": asset.headers.get("etag") } });
      assert.equal(unchanged.status, 304);
      await unchanged.arrayBuffer();
    }
    const browserDenied = await dispatch(worker, "https://novi.test/api/v1/tv/browser?section=title");
    assert.equal(browserDenied.status, 401);
    assert.equal(browserDenied.headers.get("access-control-allow-origin"), null);
    const accountChanged = await dispatch(worker, "https://novi.test/api/v1/tv/browser?section=title", { headers: { cookie, "x-novi-tv-account": "other-viewer" } });
    assert.equal(accountChanged.status, 409);
    assert.equal((await accountChanged.json()).code, "tv_account_changed");
    const browserConfig = await dispatch(worker, "https://novi.test/api/v1/tv/browser?section=config", { headers: { cookie, "x-novi-tv-account": user.id } });
    assert.equal(browserConfig.status, 400);
    const foreignTv = await dispatch(worker, "https://novi.test/api/v1/tv/browser?section=logout", { method: "POST", headers: { cookie, origin: "https://foreign.test", "x-novi-tv-account": user.id } });
    assert.equal(foreignTv.status, 403);
    const standalone = "https://novi.test/api/v1/tv/standalone";
    const preflight = await dispatch(worker, standalone, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "GET", "access-control-request-headers": "authorization" } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
    const standaloneConfig = await dispatch(worker, standalone + "?section=config");
    assert.equal(standaloneConfig.status, 200);
    assert.deepEqual(Object.keys(await standaloneConfig.json()).sort(), ["publishableKey", "url"]);
    const updates = await dispatch(worker, standalone + "?section=updates", {
      headers: { authorization: `Bearer ${token}`, origin: "null" },
    });
    assert.equal(updates.status, 200);
    assert.equal(updates.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(await updates.json(), { release: target === "preview" ? { version: "0.1.2", tag: "webos-v0.1.2" } : null });
    const standaloneDenied = await dispatch(worker, standalone + "?section=watchlist", { headers: { cookie, origin: "null" } });
    assert.equal(standaloneDenied.status, 401);
    assert.equal(standaloneDenied.headers.get("access-control-allow-origin"), "*");
    await standaloneDenied.arrayBuffer();
    const writePreflight = await dispatch(worker, standalone, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
    assert.equal(writePreflight.status, 204);
    assert.match(writePreflight.headers.get("access-control-allow-methods"), /POST/);
    assert.match(writePreflight.headers.get("access-control-allow-headers"), /content-type/i);
    const cookieOnlyWrite = await dispatch(worker, standalone, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ action: "watchlist", value: true, mediaType: "movie", tvdbId: 42 }) });
    assert.equal(cookieOnlyWrite.status, 401);
    await cookieOnlyWrite.arrayBuffer();
    const phoneConnect = await dispatch(worker, "https://novi.test/tv/connect");
    assert.equal(phoneConnect.status, 200, "phone page must capture fragment before a login redirect");
    const phoneHtml = await phoneConnect.text();
    assert.match(phoneHtml, /Connect your TV/);
    assert.match(phoneHtml, /Phone sign-in is not available yet/);
    const pairingCapabilities = await dispatch(worker, "https://novi.test/api/v1/auth/tv-pairing/capabilities", { headers: { origin: "null" } });
    assert.equal(pairingCapabilities.status, 200);
    assert.deepEqual(await pairingCapabilities.json(), { enabled: false });
    assert.equal(pairingCapabilities.headers.get("access-control-allow-origin"), "*");
    const pairingUrl = "https://novi.test/api/v1/auth/tv-pairing/start";
    const pairingPreflight = await dispatch(worker, pairingUrl, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
    assert.equal(pairingPreflight.status, 204);
    assert.equal(pairingPreflight.headers.get("access-control-allow-origin"), "*");
    const pairingOutbound = outbound;
    // Any TV runtime origin may run device pairing; only the device secret authorizes it.
    const pairingDisabled = await dispatch(worker, pairingUrl, { method: "POST", headers: { origin: "app://tv.example", "sec-fetch-site": "cross-site", "content-type": "application/json" }, body: JSON.stringify({ target: "ipk", label: "TV" }) });
    assert.equal(pairingDisabled.status, 503);
    assert.equal((await pairingDisabled.json()).code, "pairing_not_ready");
    assert.equal(pairingDisabled.headers.get("access-control-allow-origin"), "*");
    assert.equal(outbound, pairingOutbound, "disabled pairing must not access database or identity providers");
    const pairingApproval = await dispatch(worker, "https://novi.test/api/v1/auth/tv-pairing/approve", { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: "{}" });
    assert.equal(pairingApproval.status, 403, "the device-pairing exception never authorizes phone approval");
    const playDenied=await dispatch(worker,"https://novi.test/api/v1/tv/play-target",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mediaType:"movie",tvdbId:42})});
    assert.equal(playDenied.status,401);await playDenied.arrayBuffer();
    const playChanged=await dispatch(worker,"https://novi.test/api/v1/tv/play-target",{method:"POST",headers:{cookie,"content-type":"application/json",origin:"https://novi.test"},body:JSON.stringify({expectedUserId:"another-viewer",mediaType:"movie",tvdbId:42})});
    assert.equal(playChanged.status,409);assert.match(playChanged.headers.get("cache-control"),/private.*no-store/);await playChanged.arrayBuffer();
    for(const path of ["/tv","/tv?view=movie","/tv?view=watchlist"]){
      const entry = await dispatch(worker, `https://novi.test${path}`, { headers: { cookie }, redirect: "manual" });
      const destination = new URL("/tv/app" + new URL(path, "https://novi.test").search, "https://novi.test");
      // React may flush its Suspense fallback before redirecting. In that case
      // Next returns a 200 with an inline redirect rather than an HTTP 307.
      if (entry.status === 307) {
        const location = new URL(entry.headers.get("location"), "https://novi.test");
        assert.equal(location.pathname + location.search, destination.pathname + destination.search);
        await entry.arrayBuffer();
      } else {
        assert.equal(entry.status, 200);
        assert.ok((await entry.text()).includes(destination.pathname + destination.search), "streamed TV entry must redirect to the shared shell");
      }
      const shell=await dispatch(worker, destination.href, {headers:{cookie}});
      assert.equal(shell.status,200,await shell.clone().text());
      const html = await shell.text();
      assert.match(html, /aria-label="TV navigation"/);
      assert.match(html, /id="rows"/);
      assert.match(html, /src="\/tv\/assets\/launcher.js"/);
      assert.match(html, /hosted:true/);
      // The intercepted egress rejects catalog, personal-data and media calls:
      // authenticated SSR must return the shell without waiting for those reads.
    }
    let throttled;
    for (let i = 0; i < 20; i++) { const response = await dispatch(worker, "https://novi.test/api/v1/auth/config"); throttled = response.status; await response.arrayBuffer(); }
    assert.equal(throttled, 429, "cloud request limits ignore the test-auth flag");
    const idle = outbound; await new Promise(resolve => setTimeout(resolve, 250)); assert.equal(outbound, idle, "idle worker must not poll");
    measurements.push({ instance: cold ? "first" : "independent", wallMs: Math.round(performance.now() - at), configurationReads: reads, idleRequests: 0 });
  } finally { await worker.dispose(); }
}
const before = outbound;
const invalidIdentities = target === "preview"
  ? [{ NOVI_SERVER_ID: fixture.NOVI_PRODUCTION_SERVER_ID }, { SUPABASE_URL: fixture.NOVI_PRODUCTION_SUPABASE_URL }]
  : [{ NOVI_SERVER_ID: "wrong-production" }, { SUPABASE_URL: "https://wrong.supabase.co" }, { NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "true" }];
for (const overrides of [...invalidIdentities, { NOVI_PLAYBACK_TOKEN_SECRET: "" }]) {
  const worker = await start(overrides);
  try { const response = await dispatch(worker, "https://novi.test/api/v1/auth/config"); assert.equal(response.status, 503); assert.match(response.headers.get("cache-control"), /no-store/); }
  finally { await worker.dispose(); }
}
assert.equal(outbound, before, "bad deployment pins must fail before any storage read");
if (target === "preview") {
  const shared = await start({ NOVI_PRODUCTION_SUPABASE_URL: fixture.SUPABASE_URL, NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "true" });
  try { const response = await dispatch(shared, "https://novi.test/api/v1/auth/config"); assert.equal(response.status, 200); await response.arrayBuffer(); }
  finally { await shared.dispose(); }
  const beforeUnsafeShared = outbound;
  const unsafeShared = await start({ NOVI_PRODUCTION_SUPABASE_URL: fixture.SUPABASE_URL, NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "true", NOVI_CLOUD_MAINTENANCE_ENABLED: "true" });
  try { const response = await dispatch(unsafeShared, "https://novi.test/api/v1/auth/config"); assert.equal(response.status, 503); }
  finally { await unsafeShared.dispose(); }
  assert.equal(outbound, beforeUnsafeShared, "unsafe shared-project preview must fail before storage reads");
}

// Exercise the actual Workflow binding and compiled entrypoint without browser
// polling. PostgREST writes and TorBox egress stay inside this fixture.
{
  const id = "22222222-2222-4222-8222-222222222222", video = "YE7VzlLtp-4";
  const collectionId = "33333333-3333-4333-8333-333333333333";
  const apiKey = "runtime-fixture-torbox-key";
  const workflowUrl = "https://novi.test/api/v1/my-content/imports";
  let batch, source, creates = 0, airlocks = 0;
  const item = { video_id: video, web_id: null, file_id: null, state: "queued", error: null, airlock: "none", collections: {} };
  const collection = { id: collectionId, name: "Imported videos", position: 0, description: "", items: [], updated_at: new Date().toISOString() };
  const fakeDownload = { id: 20, name: "Source.mp4", airlocked: false, size: 100,
    original_url: `https://www.youtube.com/watch?v=${video}`, download_finished: true,
    files: [{ id: 0, name: "Source.mp4", mimetype: "video/mp4", size: 100 }] };
  const workflowWorker = await start({ TORBOX_API_KEY: apiKey }, async (request, url) => {
    if (url.origin === "https://api.torbox.app") {
      assert.equal(request.headers.get("authorization"), `Bearer ${apiKey}`);
      let data;
      if (url.pathname.endsWith("/createwebdownload")) {
        assert.deepEqual([...await request.formData()], [["link", fakeDownload.original_url]]);
        creates++;
        data = { webdownload_id: fakeDownload.id };
      } else if (url.pathname.endsWith("/mylist")) {
        data = creates ? [fakeDownload] : [];
      } else if (url.pathname.endsWith("/user/stats")) {
        data = { general: { airlock_storage_limit: 1000, airlocked_downloads: 0 } };
      } else {
        assert.equal(url.pathname, "/v1/api/webdl/editwebdownload");
        assert.deepEqual(await request.json(), { webdl_id: fakeDownload.id, airlocked: true });
        fakeDownload.airlocked = true;
        airlocks++;
      }
      return Response.json({ success: true, data });
    }
    if (url.pathname.endsWith("/novi_custom_collections")) {
      assert.equal(url.searchParams.get("server_id"), `eq.${fixture.NOVI_SERVER_ID}`);
      assert.equal(url.searchParams.get("id"), `eq.${collectionId}`);
      if (request.method === "PATCH") Object.assign(collection, await request.json());
      return Response.json([collection]);
    }
    if (!url.pathname.includes("content_import")) return;
    assert.equal(url.origin, fixture.SUPABASE_URL);
    if (url.pathname.endsWith("/rpc/novi_start_content_import_with_collection")) {
      const args = await request.json();
      assert.equal(args.p_server_id, fixture.NOVI_SERVER_ID);
      assert.equal(args.p_requested_by, user.id);
      assert.deepEqual(args.p_video_ids, [video]);
      assert.equal(args.p_name, collection.name);
      if (batch) return Response.json("existing");
      batch = { id, provider_scope: args.p_provider_scope, video_ids: [video], collection_ids: [collectionId], save_to_airlock: true, attempt: 1, created_at: new Date().toISOString() };
      return Response.json("created");
    }
    if (url.pathname.endsWith("_batches")) {
      assert.equal(url.searchParams.get("server_id"), `eq.${fixture.NOVI_SERVER_ID}`);
      return Response.json(batch ? [batch] : []);
    }
    if (url.pathname.endsWith("_items")) {
      assert.equal(url.searchParams.get("server_id"), `eq.${fixture.NOVI_SERVER_ID}`);
      if (request.method === "PATCH") Object.assign(item, await request.json());
      return Response.json(url.searchParams.has("video_id") ? item : [item]);
    }
    assert.ok(url.pathname.endsWith("_sources"));
    if (request.method === "GET") return Response.json(source ? [source] : []);
    if (request.method === "POST") {
      const row = await request.json();
      assert.equal(row.server_id, fixture.NOVI_SERVER_ID);
      source ??= row;
      if (url.searchParams.has("select")) return Response.json({ reservation: source.reservation }, { status: 201 });
    }
    if (request.method === "PATCH") Object.assign(source, await request.json());
    return new Response(null, { status: 204 });
  });
  try {
    const startRequest = { method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ id, links: [`https://youtu.be/${video}`], collectionIds: [], saveToAirLock: true, newCollectionName: collection.name }) };
    const denied = await dispatch(workflowWorker, workflowUrl, { ...startRequest, headers: { "content-type": "application/json" } });
    assert.equal(denied.status, 401);
    const started = await dispatch(workflowWorker, workflowUrl, startRequest);
    assert.equal(started.status, 202, await started.clone().text());
    assert.doesNotMatch(await started.text(), /provider_scope|runtime-fixture-torbox-key/);
    const deadline = Date.now() + 15_000;
    while (!["failed", "complete"].includes(item.state) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(item.state, "complete", JSON.stringify(item));
    const replay = await dispatch(workflowWorker, workflowUrl, startRequest);
    assert.equal(replay.status, 202, await replay.clone().text());
    const status = await dispatch(workflowWorker, `${workflowUrl}/${id}`, { headers: { cookie } });
    assert.equal(status.status, 200, await status.clone().text());
    assert.equal((await status.json()).batch.items[0].airlock, "saved");
    assert.deepEqual(collection.items, [{ kind: "web", id: 20, fileId: 0 }]);
    assert.equal(creates, 1);
    assert.equal(airlocks, 1);
  } finally { await workflowWorker.dispose(); }
}

outage = true;
const worker = await start();
try {
  const response = await dispatch(worker, "https://novi.test/api/v1/auth/config"); assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes(fixture.SUPABASE_SECRET_KEY));
} finally { await worker.dispose(); }
console.log(JSON.stringify({ runtime: "local-workerd", target, passed: true, measurements, hostedEgressTested: false, workerCpuMeasured: false }, null, 2));
