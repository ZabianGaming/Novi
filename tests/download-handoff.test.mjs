import assert from "node:assert/strict";
import test from "node:test";
import { issueDownloadTicket, verifyDownloadTicket } from "../modules/downloads/ticket.ts";
import { preferDownloadCandidates, downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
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
test("compatible download preference promotes H264 SDR without changing relative quality order", () => {
  const items = [{title:"Movie 2160p HEVC HDR"},{title:"Movie 1080p x264 AAC"},{title:"Movie 720p H264"},{title:"Movie unknown"}];
  assert.deepEqual(preferDownloadCandidates(items), [items[1],items[2],items[3],items[0]]);
  assert.equal(downloadCompatibilityHint("Movie 1080p x264 HDR"),0);
});
