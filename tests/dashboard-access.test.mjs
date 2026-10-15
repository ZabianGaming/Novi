import assert from "node:assert/strict";
import test from "node:test";
import { ensureDashboardAccess } from "../modules/accounts/dashboard-access.ts";

const account = { id: "fixture", email: "member@example.com", email_confirmed_at: "2026-10-14", app_metadata: { provider: "email" } };
function fixture(settings = { disable_signup: true, external: { email: true } }) {
  const saves = []; let checks = 0;
  return { saves, get checks() { return checks; }, settings: async () => { checks++; return settings; }, save: async (id, metadata) => { saves.push({ id, metadata }); } };
}

test("closed-signup projects grant unassigned confirmed accounts member access", async () => {
  const dependencies = fixture();
  await ensureDashboardAccess({ ...account, app_metadata: { ...account.app_metadata, novi_role: "admin" } }, "server-one", dependencies);
  assert.deepEqual(dependencies.saves, [{ id: "fixture", metadata: { provider: "email", novi_access: true, novi_server_id: "server-one", novi_role: "member" } }]);
  assert.equal(dependencies.checks, 1);
});

test("open, unknown and anonymous signup settings never grant access", async () => {
  for (const settings of [{ disable_signup: false }, {}, { disable_signup: "true" }, { disable_signup: true, external: { anonymous: true } }]) {
    const dependencies = fixture(settings);
    await assert.rejects(ensureDashboardAccess(account, "server-one", dependencies), { status: 403 });
    assert.equal(dependencies.saves.length, 0);
  }
});

test("unconfirmed and anonymous identities cannot bootstrap access", async () => {
  for (const user of [{ ...account, email_confirmed_at: undefined }, { ...account, email: undefined }, { ...account, is_anonymous: true }]) {
    const dependencies = fixture();
    await assert.rejects(ensureDashboardAccess(user, "server-one", dependencies), { status: 403 });
    assert.equal(dependencies.checks, 0); assert.equal(dependencies.saves.length, 0);
  }
});

test("explicit denials, malformed grants and foreign server memberships remain unchanged", async () => {
  for (const app_metadata of [{ novi_access: false }, { novi_access: null }, { novi_access: true }, { novi_server_id: "another-server", novi_access: true }, { novi_server_id: "server-one" }]) {
    const dependencies = fixture();
    await assert.rejects(ensureDashboardAccess({ ...account, app_metadata }, "server-one", dependencies), { status: 403 });
    assert.equal(dependencies.checks, 0); assert.equal(dependencies.saves.length, 0);
  }
});

test("existing server grants and roles are preserved without provisioning", async () => {
  const dependencies = fixture({ disable_signup: false });
  await ensureDashboardAccess({ ...account, app_metadata: { novi_access: true, novi_server_id: "server-one", novi_role: "admin" } }, "server-one", dependencies);
  assert.equal(dependencies.checks, 0); assert.equal(dependencies.saves.length, 0);
});

test("provider outages fail closed and do not write a grant", async () => {
  const dependencies = fixture(); dependencies.settings = async () => { throw new Error("offline"); };
  await assert.rejects(ensureDashboardAccess(account, "server-one", dependencies), /offline/);
  assert.equal(dependencies.saves.length, 0);
});

test("failed metadata writes never report successful access", async () => {
  const dependencies = fixture(); dependencies.save = async () => { throw new Error("write failed"); };
  await assert.rejects(ensureDashboardAccess(account, "server-one", dependencies), /write failed/);
});
