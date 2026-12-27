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

// The built Worker against an in-memory Supabase and Resend.
const settings = { NOVI_CONFIG_ENCRYPTION_KEY: "fixture-configuration-key-at-least-32-characters", SUPABASE_URL: "https://fixture.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-public-key", SUPABASE_SECRET_KEY: "fixture-secret-key", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_SERVER_ID: HOME, RESEND_API_KEY: "fixture-resend-key" };
const previous = {}, originalFetch = globalThis.fetch;
const owner = { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", email_confirmed_at: "2026-10-14", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-10-14" };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const expires = Math.floor(Date.now() / 1000) + 3600;
const access = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: owner.id, email: owner.email, app_metadata: {}, user_metadata: {}, aud: "authenticated", role: "authenticated", iss: "https://fixture.supabase.co/auth/v1", exp: expires })}.${Buffer.alloc(32).toString("base64url")}`;
const cookie = `sb-fixture-auth-token=base64-${encode({ access_token: access, refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, expires_at: expires, user: owner })}`;
let users, emails, passwords, resendStatus, worker, created;

before(async () => {
  for (const key of [...Object.keys(settings), "NOVI_AUTH_DISABLED_FOR_TESTS"]) previous[key] = process.env[key];
  delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; Object.assign(process.env, settings);
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input?.url ?? input), body = options.body ? JSON.parse(options.body) : null, admin = "https://fixture.supabase.co/auth/v1/admin/users";
    if (url.startsWith("https://fixture.supabase.co/rest/v1/novi_server_configuration")) return Response.json([]);
    if (url === "https://fixture.supabase.co/auth/v1/user") return Response.json(owner);
    if (url === "https://api.resend.com/emails") { if (resendStatus !== 200) return Response.json({ message: "Delivery failed." }, { status: resendStatus }); emails.push(body); return Response.json({ id: "email" }); }
    if (url.startsWith(`${admin}?`)) return Response.json({ users: [...users.values()], aud: "authenticated" });
    if (url === admin && options.method === "POST") { const user = { id: `33333333-3333-4333-8333-33333333333${created++}`, email: body.email, app_metadata: { provider: "email" }, user_metadata: body.user_metadata, aud: "authenticated", created_at: "2026-12-26" }; assert.equal(body.email_confirm, false); users.set(user.id, user); return Response.json(user); }
    if (url.startsWith(`${admin}/`)) {
      const user = users.get(url.slice(admin.length + 1));
      if (!user) return Response.json({ code: 404, error_code: "user_not_found", msg: "User not found" }, { status: 404 });
      if (options.method === "DELETE") { users.delete(user.id); return Response.json({}); }
      if (options.method === "PUT") {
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
beforeEach(() => { users = new Map(); emails = []; passwords = new Map(); resendStatus = 200; created = 0; });
after(() => { globalThis.fetch = originalFetch; for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });

let peer = 0;
const send = (path, init = {}) => worker.fetch(new Request(`https://novi.stream${path}`, { ...init, headers: { "cf-connecting-ip": `10.0.0.${peer++}`, ...init.headers } }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
const post = (path, body, headers = {}) => send(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const invite = (email, displayName = "") => post("/api/v1/auth/invitations", { email, displayName }, { cookie });
const lastLink = () => new URL(/https:\/\/\S+/.exec(emails.at(-1).text)[0]);
const view = async (link) => { const response = await send(link.pathname + link.search); assert.equal(response.status, 200); return response.text(); };
const add = (values) => { const user = { id, email: "member@example.com", email_confirmed_at: "2026-10-14", app_metadata: { ...member }, user_metadata: { display_name: "Member" }, aud: "authenticated", created_at: "2026-10-14", ...values }; users.set(user.id, user); return user; };

test("an invitation can be opened repeatedly, then sets the password once", async () => {
  const response = await invite("new@example.com", "New Person");
  assert.equal(response.status, 201); assert.equal((await response.json()).state, "invited");
  const link = lastLink(); assert.equal(link.origin + link.pathname, "https://novi.stream/join/setup"); assert.match(emails[0].text, /7 days/);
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
  await invite("new@example.com"); const first = lastLink(), [before] = users.keys();
  await invite("new@example.com"); const second = lastLink();
  assert.deepEqual([...users.keys()], [before]);
  assert.match(await view(first), /newer link/); assert.match(await view(second), /Finish your profile/);
});

test("a failed email leaves the pending account and its earlier link working", async () => {
  await invite("new@example.com"); const link = lastLink();
  resendStatus = 500; assert.equal((await invite("new@example.com")).status, 424);
  assert.equal(users.size, 1); assert.match(await view(link), /Finish your profile/);
  assert.equal((await invite("other@example.com")).status, 424);
  assert.equal(users.size, 1, "an account created for a failed invitation is removed");
});

test("re-inviting an admin keeps the role and sends a one-day reset", async () => {
  const user = add({ app_metadata: { ...member, novi_role: "admin" } });
  assert.equal((await (await invite(user.email)).json()).state, "recovery-sent");
  assert.equal(user.app_metadata.novi_role, "admin"); assert.match(emails[0].text, /24 hours/); assert.match(await view(lastLink()), /Choose a new password/);
});

test("inviting another server's member adds this server, and a failed email takes it back", async () => {
  const user = add({ app_metadata: { ...member, novi_server_id: "server-two", novi_role: "admin" } }), before = structuredClone(user.app_metadata);
  resendStatus = 500; await invite(user.email); assert.deepEqual(user.app_metadata, before);
  resendStatus = 200; await invite(user.email);
  const { novi_setup: setup, ...rest } = user.app_metadata;
  assert.equal(setup.kind, "reset"); assert.deepEqual(rest, { ...before, novi_additional_server_ids: [HOME] });
});

test("an account confirmed by a dashboard link but never set up is still invited", async () => {
  const user = add({ app_metadata: { provider: "email" } });
  assert.equal((await (await invite(user.email)).json()).state, "invited"); assert.match(emails[0].text, /7 days/);
  const list = await (await send("/api/v1/auth/users", { headers: { cookie } })).json();
  assert.equal(list.users.find((entry) => entry.id === user.id).state, "pending");
});

test("unknown and malformed links are refused", async () => {
  for (const token of ["", "nonsense", `${id}.${"a".repeat(43)}`]) {
    assert.equal((await post("/api/v1/auth/setup", { token, displayName: "Name", password: "a long password" })).status, 410);
    assert.match(await view(new URL(`https://novi.stream/join/setup?token=${token}`)), /not valid/);
  }
});
