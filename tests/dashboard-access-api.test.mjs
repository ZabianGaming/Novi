import assert from "node:assert/strict";
import test from "node:test";

test("access endpoint grants only its authenticated identity and respects live signup policy", async () => {
  const keys = ["NOVI_CONFIG_ENCRYPTION_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "NOVI_OWNER_EMAIL", "NOVI_SERVER_ID", "NOVI_AUTH_DISABLED_FOR_TESTS"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "member@example.com", email_confirmed_at: "2026-10-14", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-10-14" };
  let disabled = true; const writes = [];
  delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  Object.assign(process.env, { NOVI_CONFIG_ENCRYPTION_KEY: "fixture-configuration-key-at-least-32-characters", SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-public-key", SUPABASE_SECRET_KEY: "fixture-secret-key", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_SERVER_ID: "server-one" });
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, email: user.email, app_metadata: {}, user_metadata: {}, aud: "authenticated", role: "authenticated", iss: "https://fixture.supabase.co/auth/v1", exp: Math.floor(Date.now() / 1000) + 3600 })}.${Buffer.alloc(32).toString("base64url")}`;
  const session = { access_token: token, refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  globalThis.fetch = async (input, options = {}) => {
    // No saved settings in this project.
    if (String(input?.url ?? input).startsWith("https://fixture.supabase.co/rest/v1/novi_server_configuration")) return Response.json([]);
    const url = String(input);
    if (url === "https://fixture.supabase.co/auth/v1/user") return Response.json(user);
    if (url === "https://fixture.supabase.co/auth/v1/settings") return Response.json({ disable_signup: disabled });
    if (url === `https://fixture.supabase.co/auth/v1/admin/users/${user.id}`) {
      if (options.method === "PUT") { const metadata = JSON.parse(options.body).app_metadata; writes.push(metadata); return Response.json({ ...user, app_metadata: metadata }); }
      return Response.json(user);
    }
    throw new Error(`Unexpected fixture request: ${url}`);
  };
  try {
    const { default: worker } = await import("../dist/server/index.js?dashboard-access-api");
    const request = signedIn => worker.fetch(new Request("http://localhost/api/v1/auth/access", { method: "POST", headers: { "content-type": "application/json", ...(signedIn ? { cookie: `sb-fixture-auth-token=base64-${encode(session)}` } : {}) }, body: JSON.stringify({ userId: "another-user", role: "owner" }) }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal((await request(false)).status, 401);
    const granted = await request(true); assert.equal(granted.status, 200); assert.equal((await granted.json()).refreshRequired, true);
    assert.deepEqual(writes, [{ novi_access: true, novi_server_id: "server-one", novi_role: "member" }]);
    disabled = false;
    assert.equal((await request(true)).status, 403); assert.equal(writes.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
  }
});
