import assert from "node:assert/strict";
import test from "node:test";
import { acceptsDynamicRange, acceptsHdrRelease, acceptsHdrProbe, dynamicRangeHint, dynamicRangeFileHint, dynamicRangeFromProbe } from "../modules/profiles/dynamic-range.ts";
import { normalizeStreamingProfile, validStreamingProfile } from "../modules/profiles/streaming-profile.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";
import { rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";
import { probeWatchRange, verifyWatchDynamicRange } from "../modules/acquisition/hdr-verification.ts";
import { normalizeProbe } from "../services/media-probe.mjs";

const caps = { supportsHdr10: true, supportsHlg: false, supportsDolbyVision: false };
const input = { title: "Example", year: "2020", mediaType: "movie", query: "Example 2020", runtimeMinutes: 120, hdrCapabilities: caps };
const profile = preference => ({ ...BUILT_IN_SEARCH_PROFILES[1], streaming: { preset: "1080p", gbPerHour: 1, hdrPreference: preference } });
const candidate = (id, format, gb = 2) => ({ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: id, title: `Example.2020.1080p.WEB-DL.${format}.H264.AAC`, size: gb * 1e9, sourceUrl: `magnet:?xt=urn:btih:${id.repeat(40)}`, categories: [2000], seeders: 20 });

test("legacy profiles become Auto, valid HDR choices persist, and bad choices fail validation", () => {
  assert.equal(normalizeStreamingProfile({ preset: "1080p", gbPerHour: 1 }).hdrPreference, "auto");
  for (const hdrPreference of ["auto", "sdr", "hdr"]) assert.equal(normalizeStreamingProfile({ preset: "1080p", gbPerHour: 1, hdrPreference }).hdrPreference, hdrPreference);
  assert.equal(validStreamingProfile({ preset: "1080p", gbPerHour: 1, hdrPreference: "force-dv" }), false);
});

test("HDR tags do not confuse HDRip or ordinary 10-bit video with HDR", () => {
  assert.equal(dynamicRangeHint("Example.1080p.HDRip.10bit"), "unknown");
  assert.equal(dynamicRangeHint("Example.DV.HDR10"), "hdr10");
  assert.equal(dynamicRangeHint("Example.DV"), "dolby-vision");
  assert.equal(dynamicRangeFileHint("Example.HDR10", "Example.SDR.mp4"), "sdr");
  assert.equal(dynamicRangeFromProbe([{ codecType: "video", bitDepth: 10, colorTransfer: "bt709" }]), "sdr");
});

test("probe facts identify HDR10, HLG and Dolby Vision base-layer compatibility", () => {
  const raw = normalizeProbe({ streams: [{ codec_type: "video", color_transfer: "smpte2084", side_data_list: [{ side_data_type: "DOVI configuration record", dv_profile: 5, dv_bl_signal_compatibility_id: 0 }] }] });
  assert.equal(dynamicRangeFromProbe(raw.streams), "dolby-vision");
  assert.equal(dynamicRangeFromProbe([{ codecType: "video", colorTransfer: "smpte2084", dolbyVisionProfile: 8, dolbyVisionCompatibilityId: 1 }]), "hdr10");
  assert.equal(dynamicRangeFromProbe([{ codecType: "video", colorTransfer: "arib-std-b67" }]), "hlg");
  assert.equal(acceptsDynamicRange("dolby-vision", "hdr", caps), false);
  assert.equal(acceptsDynamicRange("hdr10", "sdr", caps), false);
});

test("Auto follows device support, Prefer HDR falls back to SDR, and SDR excludes HDR", () => {
  const sdr = candidate("a", "SDR"), hdr = candidate("b", "HDR10"), dv = candidate("c", "DV");
  assert.equal(rankEligibleReleases([sdr, hdr, dv], input, profile("auto"))[0], hdr);
  assert.deepEqual(rankEligibleReleases([hdr, sdr, dv], { ...input, hdrCapabilities: {} }, profile("auto")), [sdr]);
  assert.deepEqual(rankEligibleReleases([hdr, sdr], input, profile("sdr")), [sdr]);
  assert.deepEqual(rankEligibleReleases([sdr], input, profile("hdr")), [sdr]);
  assert.equal(rankEligibleReleases([hdr], { ...input, hdrCapabilities: {} }, profile("hdr")).length, 0);
});

test("compatible cache hits beat uncached preferred HDR and uncached size ideals", async () => {
  const sdr = candidate("a", "SDR", 4), hdr = candidate("b", "HDR10");
  const ranked = rankEligibleReleases([sdr, hdr], input, profile("hdr"));
  const resolve = async item => ({ magnet: item.sourceUrl });
  assert.equal((await findCachedRelease(ranked, resolve, async () => new Set(["a".repeat(40)]))).selected.candidate, sdr);
  assert.equal((await findCachedRelease(ranked, resolve, async () => new Set(["a".repeat(40), "b".repeat(40)]))).selected.candidate, hdr);
  const compatible = rankEligibleReleases([hdr, sdr], { ...input, hdrCapabilities: {} }, profile("auto"));
  assert.equal((await findCachedRelease(compatible, resolve, async () => new Set(["b".repeat(40)]))).selected, null);
});

test("device-less background library work retains HDR candidates", () => {
  const hdr = candidate("b", "HDR10"); const background = { ...input, hdrCapabilities: undefined };
  assert.deepEqual(rankEligibleReleases([hdr], background, profile("auto")), [hdr]);
});

test("HDR requiring video conversion is rejected so an SDR alternative can be selected", () => {
  const probe = { format: "hdr10", video: { codecName: "hevc", width: 3840, height: 2160 }, bitRate: 8e6 };
  assert.equal(acceptsHdrProbe(probe, "hdr", { ...caps, maxHeight: 1080 }), false);
  assert.equal(acceptsHdrProbe(probe, "hdr", { ...caps, videoCodecs: ["h264"] }), false);
  assert.equal(acceptsHdrProbe(probe, "hdr", { ...caps, maxHeight: 2160, videoCodecs: ["hevc"] }), true);
});

test("verified incompatible HDR returns a bounded retry exclusion rather than a ready URL", async () => {
  const result = await verifyWatchDynamicRange({ state: "ready", streamHref: "/watch/21/1?delivery=hls", jobId: "21", detail: "Ready" }, { ...input, deviceId: "device_fixture", streamingProfile: profile("sdr").streaming }, async () => ({ format: "hdr10" }));
  assert.equal(result.state, "incompatible"); assert.equal(result.rejectedSource, "/watch/21/1"); assert.equal(result.streamHref, undefined);
});

test("real probe facts override filenames; temporary worker handles are released and facts cached", async () => {
  let opens = 0, releases = 0;
  const worker = { openSource: async () => { opens++; return { handleId: "fixture" }; }, probeSource: async () => ({ streams: [{ codecType: "video", codecName: "h264", width: 1920, height: 1080, colorTransfer: "bt709" }] }), releaseSource: async () => { releases++; } };
  const torbox = { getStreamSource: async () => ({ url: new URL("https://private.example/secret"), size: 1, releaseName: "Mislabelled.HDR", fileName: "video.mp4" }) };
  assert.equal((await probeWatchRange("torbox", "9121:1", worker, torbox)).format, "sdr");
  assert.equal((await probeWatchRange("torbox", "9121:1", worker, torbox)).format, "sdr");
  assert.equal(opens, 1); assert.equal(releases, 1);
  worker.probeSource = async () => { throw new Error("failed"); };
  await assert.rejects(probeWatchRange("torbox", "9122:1", worker, torbox));
  assert.equal(releases, 2);
});


test("labelled HDR exceeding the device dimensions is skipped before acquisition", () => {
  const phone = { ...caps, maxWidth: 2532, maxHeight: 1170 };
  assert.equal(acceptsHdrRelease("Deadpool.2.2018.2160p.HDR.HEVC", "auto", phone), false);
  assert.equal(acceptsHdrRelease("Deadpool.2.2018.1080p.HDR.HEVC", "auto", phone), true);
  assert.equal(acceptsHdrRelease("Deadpool.2.2018.2160p.SDR.HEVC", "auto", phone), true);
  const hdr4k = candidate("a", "2160p.HDR10"), hdr1080 = candidate("b", "1080p.HDR10");
  assert.deepEqual(rankEligibleReleases([hdr4k, hdr1080], { ...input, hdrCapabilities: phone }, profile("auto")), [hdr1080]);
});
