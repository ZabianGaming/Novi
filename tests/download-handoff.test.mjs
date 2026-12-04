import assert from "node:assert/strict";
import test from "node:test";
import { issueDownloadTicket, verifyDownloadTicket } from "../modules/downloads/ticket.ts";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
test("download tickets are scoped to one file and expire without authorizing other downloads", async () => {
  const previous = process.env.NOVI_CONFIG_ENCRYPTION_KEY; process.env.NOVI_CONFIG_ENCRYPTION_KEY = "fixture-download-secret-at-least-thirty-two";
  try {
    const now = Date.now(); const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const token = await issueDownloadTicket(id, "alice", now);
    assert.equal((await verifyDownloadTicket(token, id, now)).owner, "alice");
    assert.equal(await verifyDownloadTicket(token, "another-file", now), null);
    assert.equal(await verifyDownloadTicket(token, id, now + 3600001), null);
    assert.equal(await verifyDownloadTicket(`${token.slice(0, -3)}abc`, id, now), null);
    assert.equal(await verifyDownloadTicket("broken", id, now), null);
  } finally { if (previous === undefined) delete process.env.NOVI_CONFIG_ENCRYPTION_KEY; else process.env.NOVI_CONFIG_ENCRYPTION_KEY = previous; }
});
test("download hints rank H264 SDR above unknown names, and HEVC or HDR lowest", () => {
  assert.equal(downloadCompatibilityHint("Movie 1080p x264 AAC"),2);
  assert.equal(downloadCompatibilityHint("Movie unknown"),1);
  assert.equal(downloadCompatibilityHint("Movie 2160p HEVC HDR"),0);
  assert.equal(downloadCompatibilityHint("Movie 1080p x264 HDR"),0);
});
