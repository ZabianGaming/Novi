import assert from "node:assert/strict";
import { test } from "node:test";
import { rollUpChildren } from "../modules/acquisition/children.ts";

test("any child still importing keeps the acquisition importing", () => {
  assert.equal(rollUpChildren(["stored", "importing", "failed"]).state, "importing");
  assert.equal(rollUpChildren(["importing"]).state, "importing");
});

test("all children stored stores the acquisition", () => {
  assert.equal(rollUpChildren(["stored", "stored"]).state, "stored");
});

test("a partly imported season is a usable season, not a failure", () => {
  const result = rollUpChildren(["stored", "failed", "stored"]);
  assert.equal(result.state, "stored");
  assert.equal(result.stored, 2);
  assert.equal(result.failed, 1);
});

test("only a total loss fails the acquisition", () => {
  assert.equal(rollUpChildren(["failed", "failed"]).state, "failed");
});

test("no children yet means still importing, not already failed", () => {
  assert.equal(rollUpChildren([]).state, "importing");
});

test("unknown child states are treated as still working rather than silently dropped", () => {
  assert.equal(rollUpChildren(["probing", "stored"]).state, "importing");
});
