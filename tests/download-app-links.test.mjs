import assert from "node:assert/strict";
import test from "node:test";
import { downloadAppLinks, isAppleMobile } from "../app/downloads/app-links.ts";
test("VLC app links encode the entire signed URL and filename without losing query parameters", () => {
  const path = "/api/v1/downloads/example/file?ticket=abc.def&extra=1";
  const links = downloadAppLinks(path, "Episode & Movie.mp4", "https://novi.example");
  const vlc = new URL(links.vlcDownload);
  assert.equal(vlc.protocol, "vlc-x-callback:"); assert.equal(vlc.pathname, "/download");
  assert.equal(vlc.searchParams.get("url"), `https://novi.example${path}`);
  assert.equal(vlc.searchParams.get("filename"), "Episode & Movie.mp4");
  assert.equal(new URL(links.vlcPlay).pathname, "/stream");
  assert.equal(links.safari, `x-safari-https://novi.example${path}`);
});
test("Safari experiments require HTTPS and app links reject another origin", () => {
  assert.equal(downloadAppLinks("/file?ticket=example", "test.mp4", "http://localhost:3000").safari, null);
  assert.throws(() => downloadAppLinks("https://another.example/file", "test.mp4", "https://novi.example"));
});
test("Safari default applies to iPhones and iPads without redirecting desktop downloads", () => {
  assert.equal(isAppleMobile("Mozilla iPhone Safari", "iPhone", 5), true);
  assert.equal(isAppleMobile("Mozilla Macintosh Safari", "MacIntel", 5), true);
  assert.equal(isAppleMobile("Mozilla Macintosh Safari", "MacIntel", 0), false);
  assert.equal(isAppleMobile("Mozilla Windows Chrome", "Win32", 0), false);
});

test("direct TorBox handoffs preserve the CDN URL and original format in native links", () => {
  const href = "https://storage.tb-cdn.io/folder/Original.mkv?signature=private&file=2";
  const links = downloadAppLinks(href, "Original.mkv", "https://novi.example", true);
  assert.equal(new URL(links.vlcDownload).searchParams.get("url"), href);
  assert.equal(new URL(links.vlcDownload).searchParams.get("filename"), "Original.mkv");
  assert.equal(links.safari, href.replace("https:", "x-safari-https:"));
  for (const invalid of ["http://storage.tb-cdn.io/file", "javascript:alert(1)", "https://user:password@storage.tb-cdn.io/file"]) {
    assert.throws(() => downloadAppLinks(invalid, "file", "https://novi.example", true));
  }
});
