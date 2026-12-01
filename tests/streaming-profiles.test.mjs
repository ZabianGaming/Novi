import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_STREAMING_PROFILE, normalizeStreamingProfile, streamingTargetBytes, streamingFit, validStreamingProfile } from "../modules/profiles/streaming-profile.ts";
import { rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";

const profile = { ...BUILT_IN_SEARCH_PROFILES[1], streaming: DEFAULT_STREAMING_PROFILE };
const input = { title: "Example", year: "2020", mediaType: "movie", query: "Example 2020", runtimeMinutes: 180 };
const candidate = (id, gb, resolution = "1080p") => ({ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: id, title: `Example.2020.${resolution}.WEB-DL.H264.AAC.mp4`, size: gb * 1e9, sourceUrl: `magnet:?xt=urn:btih:${id.repeat(40)}`, categories: [2000], seeders: 20, peers: null, grabs: null, publishedAt: null });

test("default Balanced streaming targets one decimal GB per hour", () => {
  assert.deepEqual(normalizeStreamingProfile(null), { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" });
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
  assert.equal(rankEligibleReleases([hd, uhd], input, { ...profile, streaming: { preset: "cinema", gbPerHour: 4, hdrPreference: "auto" } })[0], uhd);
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
  assert.equal(streamingFit("Example S01 Complete 1080p", 1e9, DEFAULT_STREAMING_PROFILE, { ...context, individualFile: true }), 1132);
});
test("malformed preferences fall back safely; API validation rejects them", () => {
  for (const value of [{ preset: "8k", gbPerHour: 1 }, { preset: "balanced", gbPerHour: 0 }, { preset: "balanced", gbPerHour: Infinity }, { preset: "balanced", gbPerHour: "1" }]) {
    assert.equal(validStreamingProfile(value), false); assert.deepEqual(normalizeStreamingProfile(value), DEFAULT_STREAMING_PROFILE);
  }
});

test("old resolution selections map to named profiles without losing advanced preferences",()=>{
  for(const [legacy,preset] of [["720p","compact"],["1080p","balanced"],["2160p","cinema"]]) {
    assert.deepEqual(normalizeStreamingProfile({preset:legacy,gbPerHour:2.5,hdrPreference:"sdr"}),{preset,gbPerHour:2.5,hdrPreference:"sdr",releaseLanguage:"english"});
  }
});

test("English-only rejects foreign release tags before ranking without treating the movie title or subtitles as audio", () => {
  const request = { ...input, title: "French Exit", query: "French Exit 2020" };
  const eligible = { ...candidate("a", 8, "720p"), title: "French.Exit.2020.720p.WEB-DL.French.Subs" };
  const tagged = ["FRENCH", "DUAL_AUDIO_RUS", "[EN+JP]"].map((tag, index) => ({
    ...candidate(String(index + 1), 3, "2160p"), title: `French.Exit.2020.2160p.WEB-DL.${tag}`, seeders: 999,
  }));
  const indexed = { ...candidate("b", 3), title: "French.Exit.2020.1080p.WEB-DL", languageTags: ["en", "es"] };
  assert.deepEqual(rankEligibleReleases([...tagged, indexed, eligible], request, profile), [eligible]);
  const anyLanguage = normalizeStreamingProfile({ ...DEFAULT_STREAMING_PROFILE, releaseLanguage: "any" });
  assert.deepEqual(rankEligibleReleases([indexed], request, { ...profile, streaming: anyLanguage }), [indexed]);
});

test("system weights change real release ranking for a user's selected profile",()=>{
  const hd=candidate("a",3),uhd=candidate("b",12,"2160p");
  const selected={...profile,quality:100,efficientSize:0};
  assert.equal(rankEligibleReleases([hd,uhd],input,selected)[0],uhd);
  assert.equal(rankEligibleReleases([uhd,hd],input,{...selected,quality:0,efficientSize:100})[0],hd);
  const context={runtimeMinutes:180,individualFile:true};
  assert.ok(streamingFit(uhd.title,uhd.size,DEFAULT_STREAMING_PROFILE,{...context,qualityWeights:selected})>streamingFit(hd.title,hd.size,DEFAULT_STREAMING_PROFILE,{...context,qualityWeights:selected}));
});

test("season pack files need a sensible size and resolution, not the ideal single-file target", async () => {
  const { acceptableSeasonPackFile, nearStreamingTarget } = await import("../modules/profiles/streaming-profile.ts");
  const balanced = { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" };
  const episode = { mediaType: "series", runtimeMinutes: 46, individualFile: true };
  const file = (name, gb) => [name, gb * 1e9, balanced, episode];
  // Real Lioness S02 pack files: rejected by the near-ideal check, acceptable as a pack.
  assert.equal(nearStreamingTarget(...file("Lioness.2023.S02E02.1080p.AMZN.mp4", 0.69)), false);
  assert.equal(acceptableSeasonPackFile(...file("Lioness.2023.S02E02.1080p.AMZN.mp4", 0.69)), true);
  assert.equal(acceptableSeasonPackFile(...file("Special.Ops.Lioness.S02E02.1080p.WEBRip.x265-KONTRAST.mp4", 0.95)), true);
  assert.equal(acceptableSeasonPackFile(...file("Lioness.2023.S02E02.720p.x265-TiPEX.mkv", 0.45)), true);
  // Far outside the size target, or SD.
  assert.equal(acceptableSeasonPackFile(...file("Lioness.S02E02.2160p.HEVC-Vyndros.mkv", 2.76)), false);
  assert.equal(acceptableSeasonPackFile(...file("Lioness.S02E02.1080p.x264.mkv", 0.3)), false);
  assert.equal(acceptableSeasonPackFile(...file("Lioness.2023.S02E02.480p.x264-RUBiK.mkv", 0.39)), false);
  // Cinema requires 1080p or better; an SDR-only preference rejects HDR files.
  assert.equal(acceptableSeasonPackFile("Lioness.S02E02.720p.mkv", 3e9, { ...balanced, preset: "cinema", gbPerHour: 4 }, episode), false);
  assert.equal(acceptableSeasonPackFile("Lioness.S02E02.2160p.HDR10.mkv", 3e9, { ...balanced, preset: "cinema", gbPerHour: 4, hdrPreference: "sdr" },
    { ...episode, hdrCapabilities: { supportsHdr10: true } }), false);
});
