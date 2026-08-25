import assert from "node:assert/strict";
import test from "node:test";
import { audiobookCandidateScore, isStalledAudiobookDownload } from "../modules/audiobooks/matching.ts";
import { parseAudiobookBayDetail, parseAudiobookBaySearch } from "../modules/indexers/audiobookbay.ts";

test("AudiobookBay search keeps English books and reads release metadata", () => {
  const html = `<div class="post"><div class="postTitle"><h2><a href="/abss/rich-dad/">Rich Dad, Poor Dad - Robert T. Kiyosaki</a></h2></div><div class="postInfo">Language: English<span>Keywords: Finance</span></div><p>Posted: 7 Apr 2020<br>Format: <span>M4B</span> / Bitrate: <span>128 Kbps</span><br>File Size: <span>239.09</span> MBs</p></div><div class="post"><div class="postTitle"><a href="/abss/spanish/">Padre Rico - Robert Kiyosaki</a></div><div class="postInfo">Language: Spanish</div></div>`;
  const rows = parseAudiobookBaySearch(html);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].format, "M4B");
  assert.equal(rows[0].bitrate, "128 Kbps");
  assert.equal(rows[0].size, 239.09 * 1024 ** 2);
  assert.equal(rows[0].href, "https://audiobookbay.lu/abss/rich-dad/");
});

test("AudiobookBay detail extracts the exact info hash needed for a magnet", () => {
  const detail = parseAudiobookBayDetail(`<table><tr><td>Info Hash:</td><td>2b9c88ecc4866d4ef0b8561dbfd081f71b9ab600</td></tr></table><p>Unabridged</p>`);
  assert.deepEqual(detail, { infoHash: "2b9c88ecc4866d4ef0b8561dbfd081f71b9ab600", unabridged: true });
});

test("the dedicated audiobook source beats a weak generic match", () => {
  const preferred = { providerId: "audiobookbay", title: "Rich Dad, Poor Dad - Robert T. Kiyosaki [M4B 128 Kbps Unabridged]", seeders: null };
  const weak = { providerId: "limetorrents", title: "Rich Dad Poor Dad By Robert T Kiyosaki Audiobook", seeders: 2 };
  const dead = { ...weak, seeders: 0 };
  assert.ok(audiobookCandidateScore(preferred, "Rich Dad Poor Dad", "Robert T. Kiyosaki") > audiobookCandidateScore(weak, "Rich Dad Poor Dad", "Robert T. Kiyosaki"));
  assert.ok(audiobookCandidateScore(dead, "Rich Dad Poor Dad", "Robert T. Kiyosaki") < audiobookCandidateScore(weak, "Rich Dad Poor Dad", "Robert T. Kiyosaki"));
});

test("TorBox no-seed jobs are recognized as stalled rather than reusable", () => {
  assert.equal(isStalledAudiobookDownload({ name: "Rich Dad Poor Dad", state: "stalled (no seeds)", progress: 0, ready: false, files: [] }), true);
  assert.equal(isStalledAudiobookDownload({ name: "Rich Dad Poor Dad", state: "downloading", progress: 0.02, ready: false, files: [] }), false);
});
