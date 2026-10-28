import assert from "node:assert/strict";
import test from "node:test";
import { TorBoxClient } from "../modules/torbox/client.ts";

let sequence = 0;
async function configured(action) {
  const previous = { key: process.env.TORBOX_API_KEY, consent: process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE };
  process.env.TORBOX_API_KEY = `stream-fixture-${++sequence}`;
  delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
  try { await action(); }
  finally {
    for (const [key, value] of [["TORBOX_API_KEY", previous.key], ["NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE", previous.consent]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}
const torrent = { id: 99, name: "Pokemon Seasons 1-5", download_finished: true, files: [{ id: 184, name: "Pokemon - 221 - A Parent Trapped.mkv", mimetype: "video/x-matroska" }] };
function fixture({ record = torrent, link = "https://flux-007.wnam.tb-cdn.io/stream/fixture/playlist.m3u8?token=presigned", response } = {}) {
  const calls = [];
  return { calls, client: new TorBoxClient(async (input, init) => {
    const url = new URL(input); calls.push(url);
    assert.equal(init.headers.authorization, `Bearer ${process.env.TORBOX_API_KEY}`);
    if (url.pathname.endsWith("/mylist")) return Response.json({ success: true, data: record });
    assert.equal(url.pathname, "/v1/api/stream/createstream");
    return response?.() ?? Response.json({ success: true, data: { id: 99, file_id: 184, hls_url: link, user_token: "must-not-be-returned", presigned_token: "must-not-be-returned", metadata: {} } });
  }) };
}

test("provider streaming validates the exact cached file and returns only safe playback fields", () => configured(async () => {
  const f = fixture(); const source = await f.client.getProviderStreamSource(99, 184);
  assert.equal(source.mediaType, "application/vnd.apple.mpegurl");
  assert.match(source.url.href, /playlist\.m3u8/);
  assert.equal(source.fileName, torrent.files[0].name);
  assert.deepEqual(Object.keys(source).sort(), ["fileName", "mediaType", "releaseName", "size", "url"]);
  assert.equal(f.calls[1].searchParams.get("id"), "99");
  assert.equal(f.calls[1].searchParams.get("file_id"), "184");
  assert.equal(f.calls[1].searchParams.get("scrobbling_enabled"), "false");
}));

test("provider streaming retains missing-file, infection and readiness checks before creation", () => configured(async () => {
  for (const [record, code] of [
    [{ ...torrent, files: [] }, "torbox_file_not_found"],
    [{ ...torrent, files: [{ ...torrent.files[0], infected: true }] }, "torbox_file_not_found"],
    [{ ...torrent, download_finished: false }, "torbox_download_not_ready"],
  ]) {
    const f = fixture({ record });
    await assert.rejects(f.client.getProviderStreamSource(99, 184), error => error.code === code);
    assert.equal(f.calls.length, 1);
  }
}));

test("provider streaming rejects malformed links, private destinations and foreign CDNs", () => configured(async () => {
  for (const link of [null, {}, "not a URL", "http://flux.tb-cdn.io/playlist.m3u8", "https://127.0.0.1/playlist.m3u8", "https://api.torbox.app/playlist.m3u8", "https://evil.test/playlist.m3u8", "https://flux.tb-cdn.io/file.mp4", "https://user:password@flux.tb-cdn.io/playlist.m3u8", "https://flux.tb-cdn.io:8443/playlist.m3u8"]) {
    await assert.rejects(fixture({ link }).client.getProviderStreamSource(99, 184), error => ["torbox_invalid_stream_link", "torbox_stream_policy_blocked"].includes(error.code));
  }
}));

test("HLS credential-bearing links still require the existing explicit account-key consent", () => configured(async () => {
  const link = `https://flux.tb-cdn.io/stream/playlist.m3u8?token=${process.env.TORBOX_API_KEY}`;
  await assert.rejects(fixture({ link }).client.getProviderStreamSource(99, 184), error => error.code === "torbox_direct_credential_required");
  process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = "true";
  assert.equal((await fixture({ link }).client.getProviderStreamSource(99, 184)).url.href, link);
}));

test("provider errors remain errors and never substitute raw MKV playback", () => configured(async () => {
  const f = fixture({ response: () => Response.json({ success: false, error: "PLAN_RESTRICTED_FEATURE" }, { status: 500 }) });
  await assert.rejects(f.client.getProviderStreamSource(99, 184), error => error.code === "torbox_request_failed");
  assert.equal(f.calls.length, 2);
  const mismatched = fixture({ response: () => Response.json({ success: true, data: { id: 99, file_id: 185, hls_url: "https://flux.tb-cdn.io/playlist.m3u8" } }) });
  await assert.rejects(mismatched.client.getProviderStreamSource(99, 184), error => error.code === "torbox_stream_file_mismatch");
}));

test("only current Pro accounts enable compatible streaming and capability cache is account scoped", async () => {
  for (const [plan, expires, expected] of [[2, "2099-01-01", true], [1, "2099-01-01", false], [0, "2099-01-01", false], [2, "2000-01-01", false]]) {
    await configured(async () => {
      let calls = 0;
      const client = new TorBoxClient(async () => { calls++; return Response.json({ success: true, data: { plan, premium_expires_at: expires } }); });
      assert.equal(await client.supportsWebStreaming(), expected);
      assert.equal(await client.supportsWebStreaming(), expected);
      assert.equal(calls, 1);
    });
  }
});
