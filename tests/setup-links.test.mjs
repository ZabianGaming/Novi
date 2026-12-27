import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { accessGrant, createSetupToken, parseSetupToken, setupLinkState } from "../modules/accounts/setup-link.ts";

const DAY = 86_400_000, HOME = "server-one", id = "11111111-1111-4111-8111-111111111111";
const member = { novi_access: true, novi_server_id: HOME, novi_role: "member" };

test("a link stays valid until it is used, replaced or expired", () => {
  const now = Date.now(), { token, pending } = createSetupToken(id, "invite", now), { userId, secret } = parseSetupToken(token);
  assert.equal(userId, id);
  assert.ok(!JSON.stringify(pending).includes(secret), "only a hash is stored");
  const account = { id, app_metadata: { ...member, novi_setup: pending } };
  assert.equal(setupLinkState(account, secret, HOME, now), "valid");
  assert.equal(setupLinkState(account, secret, HOME, now + 7 * DAY - 1), "valid");
  assert.equal(setupLinkState(account, secret, HOME, now + 7 * DAY), "expired");
  assert.equal(setupLinkState(account, "x".repeat(43), HOME, now), "replaced");
  assert.equal(setupLinkState({ id, email_confirmed_at: "2026-12-26", app_metadata: member }, secret, HOME, now), "used");
  assert.equal(setupLinkState({ ...account, app_metadata: { ...account.app_metadata, novi_access: false } }, secret, HOME, now), "invalid", "revoked access also stops the link");
  assert.equal(setupLinkState(account, secret, "server-two", now), "invalid");
  assert.equal(Date.parse(createSetupToken(id, "reset", now).pending.expiresAt) - now, DAY);
  for (const value of [undefined, "", id, `${id}.short`, ["a"], `${id}/../x.${secret}`]) assert.equal(parseSetupToken(value), null);
});

test("granting access never changes an existing role or home server", () => {
  assert.deepEqual(accessGrant({ ...member, novi_role: "admin" }, HOME), {});
  assert.deepEqual(accessGrant({ ...member, novi_role: "admin", novi_additional_server_ids: ["server-two"] }, "server-three"), { novi_additional_server_ids: ["server-two", "server-three"] });
  assert.deepEqual(accessGrant({}, HOME), { ...member, novi_additional_server_ids: null });
  assert.deepEqual(accessGrant({ novi_access: false, novi_server_id: "server-two", novi_role: "admin" }, HOME), { ...member, novi_additional_server_ids: null }, "a revoked account returns as a member");
});

// The built Worker against an in-memory Supabase.
const settings = { NOVI_CONFIG_ENCRYPTION_KEY: "fixture-configuration-key-at-least-32-characters", SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-public-key", SUPABASE_SECRET_KEY: "fixture-secret-key", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_SERVER_ID: HOME };
const previous = {}, originalFetch = globalThis.fetch;
const owner = { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", email_confirmed_at: "2026-10-14", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-10-14" };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const expires = Math.floor(Date.now() / 1000) + 3600;
const helper = { ...owner, id: "44444444-4444-4444-8444-444444444444", email: "helper@example.com", app_metadata: { ...member, novi_role: "admin" } };
const accessToken = (user) => `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, email: user.email, app_metadata: user.app_metadata, user_metadata: {}, aud: "authenticated", role: "authenticated", iss: "https://fixture.supabase.co/auth/v1", exp: expires })}.${Buffer.alloc(32).toString("base64url")}`;
const cookieFor = (user) => `sb-fixture-auth-token=base64-${encode({ access_token: accessToken(user), refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, expires_at: expires, user })}`;
const cookie = cookieFor(owner), helperCookie = cookieFor(helper);
let users, passwords, saveFails, worker, created;

before(async () => {
  for (const key of [...Object.keys(settings), "NOVI_AUTH_DISABLED_FOR_TESTS"]) previous[key] = process.env[key];
  delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; Object.assign(process.env, settings);
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input?.url ?? input), body = options.body ? JSON.parse(options.body) : null, admin = "https://fixture.supabase.co/auth/v1/admin/users";
    if (url.startsWith("https://fixture.supabase.co/rest/v1/novi_server_configuration")) return Response.json([]);
    if (url === "https://fixture.supabase.co/auth/v1/user") return Response.json(new Headers(options.headers).get("authorization") === `Bearer ${accessToken(helper)}` ? helper : owner);
    if (url.startsWith(`${admin}?`)) return Response.json({ users: [...users.values()], aud: "authenticated" });
    if (url === admin && options.method === "POST") { const user = { id: `33333333-3333-4333-8333-33333333333${created++}`, email: body.email, app_metadata: { provider: "email" }, user_metadata: body.user_metadata, aud: "authenticated", created_at: "2026-12-26" }; assert.equal(body.email_confirm, false); users.set(user.id, user); return Response.json(user); }
    if (url.startsWith(`${admin}/`)) {
      const user = users.get(url.slice(admin.length + 1));
      if (!user) return Response.json({ code: 404, error_code: "user_not_found", msg: "User not found" }, { status: 404 });
      if (options.method === "DELETE") { users.delete(user.id); return Response.json({}); }
      if (options.method === "PUT") {
        if (saveFails) return Response.json({ code: 500, msg: "Unavailable" }, { status: 500 });
        for (const key of ["app_metadata", "user_metadata"]) if (body[key]) user[key] = Object.fromEntries(Object.entries({ ...user[key], ...body[key] }).filter(([, value]) => value !== null));
        if (body.password) passwords.set(user.id, body.password);
        if (body.email_confirm) user.email_confirmed_at = "2026-12-26";
      }
      return Response.json(user);
    }
    throw new Error(`Unexpected fixture request: ${url}`);
  };
  ({ default: worker } = await import("../dist/server/index.js?setup-links"));
});
beforeEach(() => { users = new Map(); passwords = new Map(); saveFails = false; created = 0; });
after(() => { globalThis.fetch = originalFetch; for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });

let peer = 0;
const send = (path, init = {}) => worker.fetch(new Request(`https://novi.stream${path}`, { ...init, headers: { "cf-connecting-ip": `10.0.0.${peer++}`, ...init.headers } }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
const post = (path, body, headers = {}) => send(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const invite = (email, displayName = "", as = cookie) => post("/api/v1/auth/invitations", { email, displayName }, { cookie: as });
const createLink = async (email, displayName) => { const response = await invite(email, displayName); assert.equal(response.status, 201); const result = await response.json(); return { ...result, link: result.link && new URL(result.link) }; };
const view = async (link) => { const response = await send(link.pathname + link.search); assert.equal(response.status, 200); return response.text(); };
const add = (values) => { const user = { id, email: "member@example.com", email_confirmed_at: "2026-10-14", app_metadata: { ...member }, user_metadata: { display_name: "Member" }, aud: "authenticated", created_at: "2026-10-14", ...values }; users.set(user.id, user); return user; };

test("an invitation can be opened repeatedly, then sets the password once", async () => {
  const { state, link, lifetime } = await createLink("new@example.com", "New Person");
  assert.equal(state, "invited"); assert.equal(lifetime, "7 days"); assert.equal(link.origin + link.pathname, "https://novi.stream/join/setup");
  for (let opened = 0; opened < 3; opened++) assert.match(await view(link), /Finish your profile/);
  const [user] = users.values(); assert.equal(user.email_confirmed_at, undefined, "opening the link does not activate the account");
  const token = link.searchParams.get("token");
  assert.equal((await post("/api/v1/auth/setup", { token, displayName: "New", password: "short" })).status, 400);
  const done = await post("/api/v1/auth/setup", { token, displayName: "New", password: "a long password" });
  assert.equal(done.status, 200); assert.deepEqual(await done.json(), { email: "new@example.com" });
  assert.equal(passwords.get(user.id), "a long password"); assert.ok(user.email_confirmed_at);
  assert.deepEqual(user.app_metadata, { provider: "email", ...member });
  const again = await post("/api/v1/auth/setup", { token, displayName: "New", password: "another password" });
  assert.equal(again.status, 410); assert.match((await again.json()).detail, /already set up/); assert.equal(passwords.get(user.id), "a long password");
  assert.match(await view(link), /already set up/);
});

test("a second invitation keeps the pending account and replaces its link", async () => {
  const { link: first } = await createLink("new@example.com"), [before] = users.keys();
  const { link: second } = await createLink("new@example.com");
  assert.deepEqual([...users.keys()], [before]);
  assert.match(await view(first), /newer one/); assert.match(await view(second), /Finish your profile/);
});

test("a failed save leaves the pending account and its earlier link working", async () => {
  const { link } = await createLink("new@example.com");
  saveFails = true; assert.equal((await invite("new@example.com")).status, 424);
  assert.equal(users.size, 1); assert.match(await view(link), /Finish your profile/);
  assert.equal((await invite("other@example.com")).status, 424);
  assert.equal(users.size, 1, "an account created for a failed invitation is removed");
});

test("a link for an active admin keeps the role and resets the password for one day", async () => {
  const user = add({ app_metadata: { ...member, novi_role: "admin" } }), { state, link, lifetime } = await createLink(user.email);
  assert.equal(state, "reset"); assert.equal(lifetime, "24 hours");
  assert.equal(user.app_metadata.novi_role, "admin"); assert.match(await view(link), /Choose a new password/);
});

test("another server's active member is added without a link to their account", async () => {
  const user = add({ app_metadata: { ...member, novi_server_id: "server-two", novi_role: "admin" } }), before = structuredClone(user.app_metadata);
  assert.deepEqual(await (await invite(user.email, "", helperCookie)).json(), { state: "added", email: user.email });
  assert.deepEqual(user.app_metadata, { ...before, novi_additional_server_ids: [HOME] });
});

test("an admin can create links for members, but not for accounts with more access", async () => {
  assert.equal((await invite("new@example.com", "", helperCookie)).status, 201);
  const user = add({}); assert.equal((await invite(user.email, "", helperCookie)).status, 201);
  for (const app_metadata of [{ ...member, novi_role: "admin" }, { ...member, novi_server_id: "server-two", novi_additional_server_ids: [HOME] }, { ...member, novi_additional_server_ids: ["server-two"] }]) {
    const target = add({ app_metadata: structuredClone(app_metadata) }), refused = await invite(target.email, "", helperCookie);
    assert.equal(refused.status, 403); assert.doesNotMatch(await refused.text(), /token=/); assert.deepEqual(target.app_metadata, app_metadata);
  }
  assert.equal((await invite(owner.email, "", helperCookie)).status, 409);
});

test("an account confirmed by a dashboard link but never set up is still invited", async () => {
  const user = add({ app_metadata: { provider: "email" } }), { state, lifetime } = await createLink(user.email);
  assert.equal(state, "invited"); assert.equal(lifetime, "7 days");
  const list = await (await send("/api/v1/auth/users", { headers: { cookie } })).json();
  assert.equal(list.users.find((entry) => entry.id === user.id).state, "pending");
});

test("unknown and malformed links are refused", async () => {
  for (const token of ["", "nonsense", `${id}.${"a".repeat(43)}`]) {
    assert.equal((await post("/api/v1/auth/setup", { token, displayName: "Name", password: "a long password" })).status, 410);
    assert.match(await view(new URL(`https://novi.stream/join/setup?token=${token}`)), /not valid/);
  }
});
