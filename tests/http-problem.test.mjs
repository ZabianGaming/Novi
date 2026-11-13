import assert from "node:assert/strict";
import test from "node:test";
import { problem, problemFor, json, noContent, readJson, NO_STORE } from "../modules/http/problem.ts";

test("problem responses are private RFC 9457 documents with a stable type and bound title", async () => {
  const response = problemFor("Fixture error")(404, "missing_title", "No such title.");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("content-type"), "application/problem+json");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("retry-after"), null);
  assert.deepEqual(await response.json(), { type: "https://novi.local/problems/missing_title", title: "Fixture error", status: 404, detail: "No such title." });
  assert.equal((await problem(400, "bad", "Bad.").json()).title, "Request error");
});

test("retry, extra fields, cache policy and extra headers are opt-in", async () => {
  const retry = problem(503, "busy", "Try later.", { retryAfter: 30, extra: { reasons: ["a"] } });
  assert.equal(retry.headers.get("retry-after"), "30");
  assert.deepEqual(await retry.json(), { retryAfterSeconds: 30, type: "https://novi.local/problems/busy", title: "Request error", status: 503, detail: "Try later.", reasons: ["a"] });
  const custom = problem(503, "busy", "Try later.", { cacheControl: "no-store", headers: { "retry-after": "3" } });
  assert.equal(custom.headers.get("cache-control"), "no-store"); assert.equal(custom.headers.get("retry-after"), "3");
  assert.equal("retryAfterSeconds" in await custom.json(), false);
});

test("json, noContent and readJson keep responses private and turn bad bodies into the caller's problem", async () => {
  const body = json({ ok: true }, { status: 201, headers: { etag: "x" } });
  assert.equal(body.status, 201); assert.equal(body.headers.get("cache-control"), NO_STORE["cache-control"]); assert.equal(body.headers.get("etag"), "x");
  const empty = noContent(); assert.equal(empty.status, 204); assert.equal(empty.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await readJson(new Request("https://x.test", { method: "POST", body: "{\"a\":1}" }), () => problem(400, "bad", "Bad.")), { a: 1 });
  const invalid = await readJson(new Request("https://x.test", { method: "POST", body: "{" }), () => problem(400, "bad", "Bad."));
  assert.ok(invalid instanceof Response); assert.equal(invalid.status, 400);
});
