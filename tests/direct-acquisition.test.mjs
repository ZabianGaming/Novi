import assert from "node:assert/strict";
import test from "node:test";
import { verifyWatchDynamicRange } from "../modules/acquisition/hdr-verification.ts";

test("direct playback accepts TorBox files for the browser to check and rejects anything else", async () => {
  const input = { directOnly: true, deviceId: "phone", title: "Example" };
  const ready = { state: "ready", streamHref: "/watch/25/2", detail: "Ready" };
  assert.equal((await verifyWatchDynamicRange(ready, input)).state, "ready");
  const other = await verifyWatchDynamicRange({ ...ready, streamHref: "/watch/local/asset" }, input);
  assert.equal(other.state, "incompatible"); assert.equal(other.rejectedSource, "/watch/local/asset");
  assert.equal((await verifyWatchDynamicRange({ state: "preparing", jobId: "1" }, input)).state, "preparing");
});
