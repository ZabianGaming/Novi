import assert from "node:assert/strict";
import { test } from "node:test";
import { rankBrowserCandidates } from "../modules/acquisition/playback-profile.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";

const candidate = (title, size, seeders = 20) => ({
  providerId: "fixture",
  providerName: "Fixture",
  protocol: "native",
  resultId: title,
  title,
  publishedAt: null,
  size,
  categories: [],
  seeders,
  peers: null,
  grabs: null,
  sourceUrl: `magnet:?xt=${encodeURIComponent(title)}`,
});

test("compact and cinema profiles make opposite soft tradeoffs", () => {
  const large4k = candidate("Example.2160p.Remux.H264.AAC.mp4", 22 * 1024 ** 3);
  const compact720 = candidate("Example.720p.WEB-DL.H264.AAC.mp4", 700 * 1024 ** 2);
  assert.equal(rankBrowserCandidates([large4k, compact720], BUILT_IN_SEARCH_PROFILES[0])[0], compact720);
  assert.equal(rankBrowserCandidates([large4k, compact720], BUILT_IN_SEARCH_PROFILES[2])[0], large4k);
});

test("a size preference never rejects the only viable release", () => {
  const onlyRelease = candidate("Example.1080p.WEB-DL.H264.AAC.mp4", 5 * 1024 ** 3, 1);
  assert.deepEqual(rankBrowserCandidates([onlyRelease], BUILT_IN_SEARCH_PROFILES[0]), [onlyRelease]);
});

test("no candidates remains an ordinary empty result", () => {
  assert.deepEqual(rankBrowserCandidates([], BUILT_IN_SEARCH_PROFILES[1]), []);
});
