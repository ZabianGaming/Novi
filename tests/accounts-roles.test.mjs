import assert from "node:assert/strict";
import { test } from "node:test";
import { isAdmin, normalizeRole } from "../modules/accounts/roles.ts";

test("owners and admins are administrators, members are not", () => {
  assert.equal(isAdmin({ role: "owner" }), true);
  assert.equal(isAdmin({ role: "admin" }), true);
  assert.equal(isAdmin({ role: "member" }), false);
});

test("a missing user is never an administrator", () => {
  assert.equal(isAdmin(null), false);
  assert.equal(isAdmin(undefined), false);
});

test("unknown stored roles fall back to the least privileged role", () => {
  assert.equal(normalizeRole("admin"), "admin");
  assert.equal(normalizeRole("owner"), "owner");
  assert.equal(normalizeRole("member"), "member");
  assert.equal(normalizeRole("superuser"), "member");
  assert.equal(normalizeRole(undefined), "member");
  assert.equal(normalizeRole(42), "member");
});
