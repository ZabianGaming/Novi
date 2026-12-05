import assert from "node:assert/strict";
import test from "node:test";
import { getSupabaseAuthConfiguration } from "../modules/accounts/supabase-config.ts";

const keys = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "NOVI_OWNER_EMAIL", "NOVI_AUTH_DISABLED_FOR_TESTS"];
const valid = { SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-publishable-key", SUPABASE_SECRET_KEY: "fixture-server-secret", NOVI_OWNER_EMAIL: "owner@example.com" };
function environment(values) { for (const key of keys) delete process.env[key]; Object.assign(process.env, values); }
async function isolated(callback) {
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try { await callback(); } finally { for (const key of keys) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]; } }
}

test("missing or malformed authentication settings never enable test/owner mode", async () => isolated(async () => {
  environment({}); assert.equal(getSupabaseAuthConfiguration().configured, false); assert.equal(getSupabaseAuthConfiguration().testMode, false);
  for (const key of Object.keys(valid)) {
    const values = { ...valid }; delete values[key]; environment(values);
    assert.equal(getSupabaseAuthConfiguration().configured, false, key);
    assert.equal(getSupabaseAuthConfiguration().testMode, false);
  }
  for (const values of [{ ...valid, SUPABASE_URL: "http://remote.example" }, { ...valid, NOVI_OWNER_EMAIL: "invalid" }, { ...valid, SUPABASE_SECRET_KEY: "short" }]) {
    environment(values); assert.equal(getSupabaseAuthConfiguration().configured, false);
  }
  for (const flag of ["0", "true", "yes"]) { environment({ NOVI_AUTH_DISABLED_FOR_TESTS: flag }); assert.equal(getSupabaseAuthConfiguration().testMode, false); }
  environment(valid); assert.equal(getSupabaseAuthConfiguration().configured, true); assert.equal(getSupabaseAuthConfiguration().testMode, false);
  environment({ NOVI_AUTH_DISABLED_FOR_TESTS: "1" }); assert.equal(getSupabaseAuthConfiguration().testMode, true);
}));

test("compiled server locks pages, operational APIs and signed handoffs when config is incomplete", async () => isolated(async () => {
  environment({});
  const { default: worker } = await import(`../dist/server/index.js?auth-lock=${Date.now()}`);
  let sequence = 0;
  const request = (path, method = "GET") => worker.fetch(new Request(`http://localhost${path}`, { method, headers: { "user-agent": `auth-lock-fixture-${++sequence}` } }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  for (const values of [{}, ...Object.keys(valid).map((key) => { const value = { ...valid }; delete value[key]; return value; })]) {
    environment(values);
    const session = await request("/api/v1/auth/session"); assert.equal(session.status, 200); assert.equal((await session.json()).user, null);
    for (const path of ["/api/v1/playlists", "/api/v1/admin/backups", "/api/v1/playback/sessions", "/api/v1/internal/test", "/api/v1/system/connection-info", "/api/v1/downloads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/file?ticket=fixture"]) {
      const response = await request(path); assert.equal(response.status, 503, path);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.doesNotMatch(await response.text(), /fixture-server-secret|local-owner/);
    }
    assert.equal((await request("/api/v1/acquisition/tick", "POST")).status, 503);
    assert.equal((await request("/api/v1/auth/access", "POST")).status, 503);
    const page = await request("/settings"); assert.ok([302, 307].includes(page.status)); assert.match(page.headers.get("location"), /\/login\?/);
  }
  environment({});
  const login = await request("/login"); assert.equal(login.status, 200);
  const html = await login.text(); assert.match(html, /Authentication setup required/); assert.doesNotMatch(html, /Continue locally|development access remains enabled/);
  assert.equal((await request("/login", "POST")).status, 503);
  const handoff = await request("/downloads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/save?ticket=fixture");
  assert.ok([302, 307].includes(handoff.status)); assert.match(handoff.headers.get("location"), /\/login\?/);
  environment(valid);
  assert.equal((await request("/api/v1/playlists")).status, 401);
  assert.equal((await request("/api/v1/auth/access", "POST")).status, 401);
  environment({ NOVI_AUTH_DISABLED_FOR_TESTS: "1" });
  const session = await request("/api/v1/auth/session"); assert.equal((await session.json()).user.id, "00000000-0000-4000-8000-000000000001");
}));
