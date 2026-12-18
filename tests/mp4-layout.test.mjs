import assert from "node:assert/strict";
import test from "node:test";
import { clearMp4LayoutCache, isFirefoxBrowser, isMp4Name, parseMp4Layout, probeMp4Layout } from "../modules/playback/mp4-layout.ts";

const box = (type, size, body = 0) => { const bytes = new Uint8Array(8 + body); new DataView(bytes.buffer).setUint32(0, size); bytes.set([...type].map(c => c.charCodeAt(0)), 4); return bytes; };
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

test("an index after the media data is detected from box headers alone", () => {
  // The layout of the file that stalled in Firefox: ftyp, free, a 2.16 GB mdat, then moov.
  assert.equal(parseMp4Layout(join(box("ftyp", 28, 20), box("free", 8), box("mdat", 2_162_627_660))), "index-last");
  assert.equal(parseMp4Layout(join(box("ftyp", 24, 16), box("moov", 5_000_000))), "index-first");
  assert.equal(parseMp4Layout(join(box("ftyp", 24, 16), box("moof", 900))), "index-first", "fragmented MP4 starts with its index");
});

test("64-bit box sizes are followed and malformed or foreign data is unknown", () => {
  const large = new Uint8Array(16); const view = new DataView(large.buffer); view.setUint32(0, 1); large.set([..."free"].map(c => c.charCodeAt(0)), 4); view.setBigUint64(8, 24n);
  assert.equal(parseMp4Layout(join(box("ftyp", 16, 8), large, new Uint8Array(8), box("mdat", 100))), "index-last");
  assert.equal(parseMp4Layout(box("mdat", 100)), "unknown", "MP4 files start with ftyp");
  assert.equal(parseMp4Layout(join(box("ftyp", 16, 8), box("free", 0))), "unknown", "a size-0 box runs to the end");
  assert.equal(parseMp4Layout(join(box("ftyp", 16, 8), box("free", 3))), "unknown");
  assert.equal(parseMp4Layout(join(box("ftyp", 16, 8), box("free", 900_000))), "unknown", "the index may be beyond the probe");
  assert.equal(parseMp4Layout(new Uint8Array(4)), "unknown");
});

test("only Gecko Firefox is treated as Firefox", () => {
  assert.equal(isFirefoxBrowser("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0"), true);
  assert.equal(isFirefoxBrowser("Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0"), true);
  assert.equal(isFirefoxBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 FxiOS/133.0 Mobile/15E148 Safari/605.1.15"), false);
  assert.equal(isFirefoxBrowser("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0"), false);
  assert.equal(isFirefoxBrowser(null, "Firefox on Windows"), true, "the registered device name is a fallback without a User-Agent");
  assert.equal(isFirefoxBrowser("Mozilla/5.0 Chrome/131.0", "Firefox on Windows"), false, "the request's own User-Agent wins");
  assert.equal(isMp4Name("Movie.2008.1080p.MP4"), true); assert.equal(isMp4Name("Movie.m4v"), true); assert.equal(isMp4Name("Movie.mkv"), false);
});

test("the probe asks for 64 KB once per file and remembers definite answers", async () => {
  clearMp4LayoutCache();
  const requests = [];
  const send = async (url, init) => { requests.push({ url: String(url), range: init.headers.range }); return new Response(join(box("ftyp", 16, 8), box("mdat", 1e9)), { status: 206 }); };
  assert.equal(await probeMp4Layout("torrent:1:0", "https://cdn.test/file.mp4", { send }), "index-last");
  assert.equal(await probeMp4Layout("torrent:1:0", "https://cdn.test/file.mp4", { send }), "index-last");
  assert.deepEqual(requests, [{ url: "https://cdn.test/file.mp4", range: "bytes=0-65535" }]);
});

test("the probe reads only the prefix when a server ignores the range", async () => {
  clearMp4LayoutCache();
  let pulled = 0, cancelled = false;
  const body = new ReadableStream({
    pull(controller) { pulled++; controller.enqueue(pulled === 1 ? join(box("ftyp", 16, 8), box("moov", 1e6)) : new Uint8Array(32_768)); },
    cancel() { cancelled = true; },
  });
  assert.equal(await probeMp4Layout("torrent:2:0", "https://cdn.test/a.mp4", { send: async () => new Response(body, { status: 200 }) }), "index-first");
  assert.ok(pulled <= 4, `read ${pulled} chunks`); assert.equal(cancelled, true);
});

test("probe failures are unknown, never thrown, and are retried later", async () => {
  clearMp4LayoutCache();
  let calls = 0;
  assert.equal(await probeMp4Layout("torrent:3:0", "https://cdn.test/a.mp4", { send: async () => { calls++; throw new TypeError("network"); } }), "unknown");
  assert.equal(await probeMp4Layout("torrent:3:0", "https://cdn.test/a.mp4", { send: async () => { calls++; return new Response(null, { status: 403 }); } }), "unknown");
  assert.equal(await probeMp4Layout("torrent:3:0", "https://cdn.test/a.mp4", { send: () => { calls++; return new Promise(() => undefined); }, timeoutMs: 5 }).catch(() => "threw"), "unknown");
  assert.equal(calls, 3);
});
