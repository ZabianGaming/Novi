import assert from "node:assert/strict";
import test from "node:test";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
test("download hints rank H264 SDR above unknown names, and HEVC or HDR lowest", () => {
  assert.equal(downloadCompatibilityHint("Movie 1080p x264 AAC"),2);
  assert.equal(downloadCompatibilityHint("Movie unknown"),1);
  assert.equal(downloadCompatibilityHint("Movie 2160p HEVC HDR"),0);
  assert.equal(downloadCompatibilityHint("Movie 1080p x264 HDR"),0);
});
