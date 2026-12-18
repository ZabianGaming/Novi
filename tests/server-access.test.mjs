import assert from "node:assert/strict";
import test from "node:test";
import { grantsServerAccess } from "../modules/accounts/server-access.ts";
import { ensureDashboardAccess } from "../modules/accounts/dashboard-access.ts";

test("an account can be granted additional servers without losing its own", () => {
  const tester = { novi_access: true, novi_server_id: "production", novi_additional_server_ids: ["preview"] };
  assert.equal(grantsServerAccess(tester, "production"), true);
  assert.equal(grantsServerAccess(tester, "preview"), true);
  assert.equal(grantsServerAccess(tester, "elsewhere"), false);
});

test("additional servers never bypass a revoked or malformed grant", () => {
  for (const app of [
    { novi_access: false, novi_server_id: "production", novi_additional_server_ids: ["preview"] },
    { novi_access: "true", novi_additional_server_ids: ["preview"] },
    { novi_access: true, novi_additional_server_ids: "preview" },
    { novi_access: true, novi_additional_server_ids: [] },
    {}, null, undefined,
  ]) assert.equal(grantsServerAccess(app, "preview"), false, JSON.stringify(app));
  assert.equal(grantsServerAccess({ novi_access: true, novi_server_id: "" }, ""), false);
});

test("dashboard sign-in accepts an additional server without rewriting the account's own server", async () => {
  const saves = [];
  await ensureDashboardAccess({ id: "tester", email: "t@example.test", email_confirmed_at: "2026-01-01", app_metadata: { novi_access: true, novi_server_id: "production", novi_additional_server_ids: ["preview"] } }, "preview", {
    settings: async () => { throw new Error("an existing grant needs no signup check"); },
    save: async (id, metadata) => { saves.push({ id, metadata }); },
  });
  assert.deepEqual(saves, []);
});
