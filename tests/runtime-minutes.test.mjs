import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { positiveMinutes } from "../modules/tvdb/client.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("TheTVDB runtimes of 0 are treated as unknown", () => {
  assert.equal(positiveMinutes(0), null);
  assert.equal(positiveMinutes(0, 132), 132, "falls through to the next positive runtime");
  assert.equal(positiveMinutes(null, undefined, -5, Number.NaN), null);
  assert.equal(positiveMinutes(148), 148);
});

test("the client sends only positive runtimes and the server accepts 0 as unknown", async () => {
  const client = await read("app/acquisition-client.ts");
  assert.ok(client.includes('runtimeMinutes: [target.runtimeMinutes, title.runtimeMinutes].find((minutes): minutes is number => typeof minutes === "number" && minutes > 0) ?? null'));
  const route = await read("app/api/v1/acquisition/watch/route.ts");
  assert.ok(route.includes("const runtime = item.runtimeMinutes === 0 ? null : item.runtimeMinutes;"));
  assert.ok(route.includes('Number(parameters.get("runtimeMinutes")) !== 0'));
  assert.ok(!route.includes("Runtime must be between 0 and 1440 minutes."));
});
