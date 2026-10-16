import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_STREAMING_PROFILE, normalizeStreamingProfile, streamingTargetBytes, streamingFit, validStreamingProfile } from "../modules/profiles/streaming-profile.ts";
import { rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";

const profile = { ...BUILT_IN_SEARCH_PROFILES[1], streaming: DEFAULT_STREAMING_PROFILE };
const input = { title: "Example", year: "2020", mediaType: "movie", query: "Example 2020", runtimeMinutes: 180 };
const candidate = (id, gb, resolution = "1080p") => ({ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: id, title: `Example.2020.${resolution}.WEB-DL.H264.AAC.mp4`, size: gb * 1e9, sourceUrl: `magnet:?xt=urn:btih:${id.repeat(40)}`, categories: [2000], seeders: 20, peers: null, grabs: null, publishedAt: null });

test("default 1080p streaming targets one decimal GB per hour", () => {
  assert.deepEqual(normalizeStreamingProfile(null), { preset: "1080p", gbPerHour: 1, hdrPreference: "auto" });
  assert.equal(streamingTargetBytes(DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 180 }), 3e9);
  assert.equal(streamingTargetBytes(DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60, mediaType: "series" }), 1e9);
});
test("targets prefer a near-sized copy over both huge and undersized releases", () => {
  const near = candidate("a", 3); const huge = candidate("b", 8.9); const tiny = candidate("c", 0.3);
  assert.equal(rankEligibleReleases([huge, tiny, near], input, profile)[0], near);
});
test("preferred resolution changes by account without excluding fallbacks", () => {
  const hd = candidate("a", 3); const uhd = candidate("b", 12, "2160p");
  assert.equal(rankEligibleReleases([uhd, hd], input, profile)[0], hd);
  assert.equal(rankEligibleReleases([hd, uhd], input, { ...profile, streaming: { preset: "2160p", gbPerHour: 4, hdrPreference: "auto" } })[0], uhd);
  assert.deepEqual(rankEligibleReleases([uhd], input, profile), [uhd]);
});
test("cached oversized or different-resolution releases beat uncached ideal copies", async () => {
  for (const fallback of [candidate("b", 6), candidate("b", 12, "2160p")]) {
    const ideal = candidate("a", 3);
    const ranked = rankEligibleReleases([fallback, ideal], input, profile);
    const result = await findCachedRelease(ranked, async item => ({ magnet: item.sourceUrl }), async () => new Set(["b".repeat(40)]));
    assert.equal(result.selected.candidate, fallback);
  }
});
test("when several releases are cached the runtime-sized choice wins", async () => {
  const ideal = candidate("a", 3); const huge = candidate("b", 8.9);
  const result = await findCachedRelease(rankEligibleReleases([huge, ideal], input, profile), async item => ({ magnet: item.sourceUrl }), async () => new Set(["a".repeat(40), "b".repeat(40)]));
  assert.equal(result.selected.candidate, ideal);
});
test("season packs use per-episode size, while actual files retain their own size", () => {
  const context = { mediaType: "series", runtimeMinutes: 60, episode: 1, seasonEpisodeCount: 15 };
  assert.equal(streamingFit("Example S01 Complete 1080p", 15e9, DEFAULT_STREAMING_PROFILE, context), streamingFit("Example S01E01 1080p", 1e9, DEFAULT_STREAMING_PROFILE, context));
  assert.equal(streamingFit("Example S01 Complete 1080p", 1e9, DEFAULT_STREAMING_PROFILE, { ...context, individualFile: true }), 1500);
});
test("malformed preferences fall back safely; API validation rejects them", () => {
  for (const value of [{ preset: "8k", gbPerHour: 1 }, { preset: "1080p", gbPerHour: 0 }, { preset: "1080p", gbPerHour: Infinity }, { preset: "1080p", gbPerHour: "1" }]) {
    assert.equal(validStreamingProfile(value), false); assert.deepEqual(normalizeStreamingProfile(value), DEFAULT_STREAMING_PROFILE);
  }
});
