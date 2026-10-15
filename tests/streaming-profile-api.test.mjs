import assert from "node:assert/strict";
import test from "node:test";

test("streaming preferences are account-scoped and choose existing TorBox copies by runtime", async () => {
  const keys = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "NOVI_OWNER_EMAIL", "NOVI_SERVER_ID", "NOVI_AUTH_DISABLED_FOR_TESTS", "TORBOX_API_KEY"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]])); const originalFetch = globalThis.fetch;
  delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  Object.assign(process.env, { SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-public-key", SUPABASE_SECRET_KEY: "fixture-secret-key", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_SERVER_ID: "server-one", TORBOX_API_KEY: "fixture-torbox-key" });
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const users = new Map(ids.map(id => [id, { id, email: `${id}@example.com`, app_metadata: { novi_access: true, novi_server_id: "server-one" }, user_metadata: { display_name: "Member" }, email_confirmed_at: "2026-10-14", aud: "authenticated", created_at: "2026-10-14" }]));
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = id => `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: id, email: users.get(id).email, app_metadata: users.get(id).app_metadata, user_metadata: users.get(id).user_metadata, aud: "authenticated", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.${Buffer.alloc(32).toString("base64url")}`;
  const session = id => ({ access_token: token(id), refresh_token: id, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: users.get(id) });
  const release = (id, size, quality = "1080p") => ({ id, name: `Example.2020.${quality}.H264.AAC`, size, download_finished: true, files: [{ id: 1, name: `Example.2020.${quality}.mp4`, size, mimetype: "video/mp4" }] });
  let releases = [release(1, 8.9e9), release(2, 1e9)]; let creates = 0;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url === "https://fixture.supabase.co/auth/v1/user") {
      const bearer = new Headers(options.headers).get("authorization").replace(/^Bearer /i, "");
      const id = JSON.parse(Buffer.from(bearer.split(".")[1], "base64url")).sub;
      if (options.method === "PUT") { const update = JSON.parse(options.body); users.get(id).user_metadata = { ...users.get(id).user_metadata, ...update.data }; }
      return Response.json(users.get(id));
    }
    if (url.includes("/auth/v1/token?grant_type=refresh_token")) return Response.json(session(JSON.parse(options.body).refresh_token));
    if (url.includes("api.torbox.app") && url.includes("/torrents/mylist")) return Response.json(releases.length ? { success: true, data: releases } : { success: false, detail: "No torrents found for this user." });
    if (url.includes("/torrents/createtorrent")) { creates++; throw new Error("Unexpected download"); }
    throw new Error("Fixture has no indexer cache results");
  };
  try {
    const { default: worker } = await import("../dist/server/index.js?streaming-profiles");
    const request = (id, path, method = "GET", body, storedSession) => worker.fetch(new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...(id ? { cookie: `sb-fixture-auth-token=base64-${storedSession ?? encode(session(id))}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal((await request(null, "/api/v1/profiles/streaming")).status, 401);
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming")).json()).profile, { preset: "1080p", gbPerHour: 1 });
    const body = { tvdbId: 1, title: "Example", year: "2020", mediaType: "movie", scope: "title", query: "Example 2020", runtimeMinutes: 60, phase: "torbox" };
    const existing = await request(ids[0], "/api/v1/acquisition/watch", "POST", body);
    assert.equal(existing.status, 200); assert.match((await existing.json()).streamHref, /\/watch\/2\/1/);
    const otherDeviceSession = encode(session(ids[0]));
    const saved = await request(ids[0], "/api/v1/profiles/streaming", "PUT", { preset: "2160p", gbPerHour: 4, userId: ids[1] });
    assert.equal(saved.status, 200); assert.match(saved.headers.get("set-cookie"), /sb-fixture-auth-token/);
    assert.equal(users.get(ids[0]).user_metadata.display_name, "Member");
    assert.equal(users.get(ids[1]).user_metadata.novi_streaming_profile, undefined);
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming")).json()).profile, { preset: "2160p", gbPerHour: 4 });
    assert.deepEqual((await (await request(ids[0], "/api/v1/profiles/streaming", "GET", undefined, otherDeviceSession)).json()).profile, { preset: "2160p", gbPerHour: 4 });
    assert.deepEqual((await (await request(ids[1], "/api/v1/profiles/streaming")).json()).profile, { preset: "1080p", gbPerHour: 1 });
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
    releases = [release(6, 2e9)]; releases[0].name = "Example.2020.1080p.HEVC"; releases[0].files[0].name = "Example.2020.1080p.HEVC.mkv";
    const compatibleFallback = await request(ids[1], "/api/v1/acquisition/watch", "POST", { ...body, phase: "acquire", preferCompatible: true });
    assert.equal(compatibleFallback.status, 200); assert.match((await compatibleFallback.json()).streamHref, /\/watch\/6\/1\?delivery=hls/); assert.equal(creates, 0);
    assert.equal((await request(ids[0], "/api/v1/profiles/streaming", "PUT", { preset: "1080p", gbPerHour: 0 })).status, 400);
    assert.equal((await request(null, "/api/v1/profiles/display-name", "PUT", { displayName: "Guest" })).status, 401);
    for (const displayName of ["", "   ", "x".repeat(61), "Name\nOther"]) assert.equal((await request(ids[0], "/api/v1/profiles/display-name", "PUT", { displayName })).status, 400);
    assert.equal((await request(ids[0], "/api/v1/profiles/display-name", "PUT", { displayName: "Other", expectedUserId: ids[1] })).status, 409);
    const nameChange = await request(ids[0], "/api/v1/profiles/display-name", "PUT", { displayName: "  New display name  ", expectedUserId: ids[0], userId: ids[1], role: "owner" });
    assert.equal(nameChange.status, 200); assert.match(nameChange.headers.get("set-cookie"), /sb-fixture-auth-token/);
    assert.deepEqual(await nameChange.json(), { userId: ids[0], displayName: "New display name" });
    assert.equal(users.get(ids[0]).user_metadata.display_name, "New display name");
    assert.equal(users.get(ids[0]).user_metadata.novi_streaming_profile.preset, "2160p");
    assert.equal(users.get(ids[1]).user_metadata.display_name, "Member");
    assert.equal(users.get(ids[0]).user_metadata.role, undefined);
    assert.equal((await (await request(ids[0], "/api/v1/auth/session")).json()).user.displayName, "New display name");
    const preferencesPage = await request(ids[1], "/account/settings");
    assert.equal(preferencesPage.status, 200); assert.match(await preferencesPage.text(), /User Settings/);

    releases = [];
    const deleted = await request(ids[1], "/api/v1/acquisition/watch", "POST", body);
    assert.equal(deleted.status, 202); assert.equal((await deleted.json()).state, "missing");
    const missingJob = await request(ids[1], "/api/v1/acquisition/watch?title=Example&year=2020&mediaType=movie&jobId=6&runtimeMinutes=60");
    assert.equal(missingJob.status, 200); assert.equal((await missingJob.json()).state, "missing");
  } finally { globalThis.fetch = originalFetch; for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } }
});
