import assert from "node:assert/strict";
import { test } from "node:test";
import { isAdmin, normalizeRole, roleForClaims } from "../modules/accounts/roles.ts";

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

test("the configured owner email is always the owner, whatever metadata says", () => {
  assert.equal(roleForClaims("owner@example.com", { novi_role: "member" }, "owner@example.com"), "owner");
});

test("a granted admin keeps admin, and everyone else is a member", () => {
  assert.equal(roleForClaims("a@example.com", { novi_role: "admin" }, "owner@example.com"), "admin");
  assert.equal(roleForClaims("b@example.com", { novi_role: "member" }, "owner@example.com"), "member");
  assert.equal(roleForClaims("c@example.com", {}, "owner@example.com"), "member");
});

test("nobody but the configured owner can claim the owner role through metadata", () => {
  assert.equal(roleForClaims("attacker@example.com", { novi_role: "owner" }, "owner@example.com"), "admin");
});

test("without a configured owner email nobody is silently promoted to owner", () => {
  assert.equal(roleForClaims("a@example.com", { novi_role: "owner" }, null), "admin");
  assert.equal(roleForClaims("a@example.com", {}, null), "member");
});
