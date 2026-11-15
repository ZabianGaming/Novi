import assert from "node:assert/strict";
import test from "node:test";
import { parseStreamDuration, TorBoxClient } from "../modules/torbox/client.ts";
import { videoDurations, resetVideoDurations } from "../modules/my-content/durations.ts";

test("TorBox stream durations become whole seconds", () => {
  assert.equal(parseStreamDuration("1:20:31.538503"), 4831);
  assert.equal(parseStreamDuration("0:03:05"), 185);
  for (const value of ["", "3:05", "1:61:00", null, 12, "0:00:00", "abc"]) assert.equal(parseStreamDuration(value), null, String(value));
});

test("the client reads the runtime from TorBox's stream metadata for that exact file", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "duration-client-key";
  const seen = [];
  const client = new TorBoxClient(async (input) => {
    const url = new URL(String(input)); seen.push(url.searchParams.get("type"));
    return Response.json({ success: true, data: { id: 7, file_id: 0, metadata: { video: { duration: "0:12:05.2" } } } });
  });
  try {
    assert.equal(await client.getWebVideoDuration(7, 0), 725);
    assert.equal(await client.getWebVideoDuration(8, 0), null, "metadata for another file is ignored");
    assert.deepEqual(seen, ["webdownload", "webdownload"]);
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("lookups run a few at a time and slow ones don't hold up the list", async () => {
  resetVideoDurations();
  let active = 0, peak = 0;
  const targets = Array.from({ length: 10 }, (_, index) => ({ webId: index + 1, fileId: 0 }));
  const lookup = async (webId) => { active++; peak = Math.max(peak, active); await new Promise((resolve) => setTimeout(resolve, webId === 10 ? 200 : 1)); active--; return webId * 60; };
  const first = await videoDurations("scope-a", targets, lookup, 50);
  assert.ok(peak <= 4, `at most four lookups at once (saw ${peak})`);
  assert.equal(first.get("1:0"), 60);
  assert.equal(first.has("10:0"), false, "a lookup still running after the wait is left out");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const second = await videoDurations("scope-a", targets, async () => { throw new Error("should be remembered"); }, 50);
  assert.equal(second.get("10:0"), 600);
  assert.equal(second.size, 10);
});

test("a failed lookup is retried later, not on every load", async () => {
  resetVideoDurations();
  let calls = 0;
  const lookup = async () => { calls++; throw new Error("TorBox down"); };
  await videoDurations("scope-b", [{ webId: 1, fileId: 0 }], lookup, 50);
  await videoDurations("scope-b", [{ webId: 1, fileId: 0 }], lookup, 50);
  assert.equal(calls, 1);
});
