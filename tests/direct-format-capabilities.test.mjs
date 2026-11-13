import assert from "node:assert/strict";
import test from "node:test";
import { directFormatAllowed } from "../modules/acquisition/direct-format.ts";
import { browserPlaybackCodecs, smoothPlaybackCodecs } from "../app/watch/codec-capabilities.ts";

const windows = { directOnly:true, deviceProfile:{directPlayProfiles:[{container:["mp4","webm"],videoCodecs:["h264","vp9","av1"]}]} };

test("Windows Chromium playback excludes optimistic HEVC support without restricting other browsers", () => {
  const all = ["h264", "hevc", "vp9", "av1"];
  for (const agent of ["Windows NT 10.0 Chrome/142.0", "Windows NT 10.0 Chrome/142.0 Edg/142.0", "Windows NT 10.0 Chromium/142.0", "Windows NT 10.0 Chrome/142.0 OPR/124.0"]) {
    const codecs = browserPlaybackCodecs(all, agent);
    assert.deepEqual(codecs, ["h264", "vp9", "av1"]);
    const input = { directOnly: true, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: codecs }] } };
    assert.equal(directFormatAllowed("Minions.2015.1080p.BluRay.x265-RARBG.mp4", input), false);
    assert.equal(directFormatAllowed("Minions.2015.1080p.BluRay.x265-RARBG.mp4", { ...input, download: true }), true);
    assert.equal(directFormatAllowed("Minions.2015.1080p.BluRay.x265-RARBG.mp4", { ...input, directOnly: false }), true);
  }
  for (const agent of ["Windows NT 10.0 Firefox/144.0", "Macintosh Chrome/142.0", "Linux Chrome/142.0", "iPhone Safari/604.1", "Android Chrome/142.0", ""]) assert.deepEqual(browserPlaybackCodecs(all, agent), all);
  assert.deepEqual(all, ["h264", "hevc", "vp9", "av1"]);
});

test("MP4 does not make HEVC eligible on a Windows profile without HEVC, even with conservative formats off",()=>{
  for(const name of ["Minions.2015.1080p.BluRay.x265-RARBG.mp4","Now.You.See.Me.2.2016.1080p.BluRay.x265-RARBG.mp4","Example.H.265.mp4"]) {
    assert.equal(directFormatAllowed(name,{...windows,preferConservativeFormats:false}),false);
  }
  assert.equal(directFormatAllowed("movie.mp4",windows,"Release.1080p.HEVC"),false);
  assert.equal(directFormatAllowed("Example.x264.mp4",windows),true);
  assert.equal(directFormatAllowed("Example.AV1.mp4",windows),true);
  assert.equal(directFormatAllowed("Example.x264.mkv",windows),false);
  assert.equal(directFormatAllowed("Unknown.mp4",windows),true);
  assert.equal(directFormatAllowed("Example.x265.mp4",{...windows,directOnly:false}),true);
  assert.equal(directFormatAllowed("Example.x265.mp4",{...windows,download:true}),true,"offline/VLC downloads are not browser decoding sessions");
});

test("eligible HEVC remains available when reported usable; file hints override pack hints",()=>{
  const supported={directOnly:true,deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264","hevc"]}]}};
  assert.equal(directFormatAllowed("Example.x265.mp4",supported),true);
  assert.equal(directFormatAllowed("Example.x264.mp4",windows,"Collection.x265"),true);
});

test("smoothness checks remove codecs explicitly reported unsupported or not smooth and cache the estimate",async()=>{
  let checks=0;
  const capabilities={decodingInfo:async config=>{checks++;assert.equal(config.type,"file");assert.equal(config.video.width,1920);return {supported:true,smooth:!config.video.contentType.includes("hvc1"),powerEfficient:false};}};
  assert.deepEqual(await smoothPlaybackCodecs(["h264","hevc","av1"],capabilities),["h264","av1"]);
  assert.equal(checks,2);
  await smoothPlaybackCodecs(["h264","hevc","av1"],capabilities);
  assert.equal(checks,2);
  assert.deepEqual(await smoothPlaybackCodecs(["hevc"],{decodingInfo:async()=>({supported:false,smooth:false})}),[]);
  assert.deepEqual(await smoothPlaybackCodecs(["hevc"],{decodingInfo:async()=>({supported:true,smooth:true,powerEfficient:false})}),["hevc"],"software decoding alone does not imply stutter");
});

test("missing, throwing or timed-out capabilities preserve known support and do not block playback",async()=>{
  assert.deepEqual(await smoothPlaybackCodecs(["h264","hevc"]),["h264","hevc"]);
  assert.deepEqual(await smoothPlaybackCodecs(["hevc"],{decodingInfo:async()=>{throw Error("Unavailable");}}),["hevc"]);
  assert.deepEqual(await smoothPlaybackCodecs(["hevc"],{decodingInfo:()=>new Promise(()=>{})},5),["hevc"]);
});


test("Pro conversion admits SDR HEVC only with an H.264/AAC device output profile", () => {
  const profile = {directOnly:true, providerStreaming:true, deviceProfile:{directPlayProfiles:[{container:["mp4"], videoCodecs:["h264"], audioCodecs:["aac"]}]}};
  assert.equal(directFormatAllowed("Example.1080p.x265.mkv", profile), true);
  assert.equal(directFormatAllowed("Example.1080p.x265.mkv", {...profile, providerStreaming:false}), false);
  assert.equal(directFormatAllowed("Example.HDR.x265.mkv", profile), false);
  assert.equal(directFormatAllowed("Example.DV.x265.mkv", profile), false);
  assert.equal(directFormatAllowed("Example.AV1.mkv", profile), false);
  assert.equal(directFormatAllowed("Example.x265.mkv", {...windows, providerStreaming:true}), false);
});

test("conversion selection skips releases named above 1080p or 10-bit, matching playback verification", () => {
  const profile = {directOnly:true, providerStreaming:true, deviceProfile:{directPlayProfiles:[{container:["mp4"], videoCodecs:["h264"], audioCodecs:["aac"]}]}};
  for (const name of ["Example.2160p.WEB-DL.x265.mkv", "Example.4K.x265.mkv", "Example.UHD.BluRay.x265.mkv", "Example.1440p.x265.mkv", "Example.1080p.x265.10bit.mkv", "Example.1080p.10-bit.HEVC.mkv", "Example.1080p.Hi10P.HEVC.mkv"]) {
    assert.equal(directFormatAllowed(name, profile), false, name);
  }
  assert.equal(directFormatAllowed("movie.mkv", profile, "Example.2160p.x265-GROUP"), false, "the release name counts too");
  assert.equal(directFormatAllowed("Example.1080p.x265.mkv", profile), true);
  assert.equal(directFormatAllowed("Example.720p.x264.mkv", profile), true);
  assert.equal(directFormatAllowed("Example.x265.mkv", profile), true, "unnamed resolution stays eligible; playback still verifies it");
  // Files the device plays directly never need conversion, so the limit does not apply.
  const hevcDevice = {directOnly:true, providerStreaming:true, deviceProfile:{directPlayProfiles:[{container:["mp4"], videoCodecs:["h264","hevc"], audioCodecs:["aac"]}]}};
  assert.equal(directFormatAllowed("Example.2160p.x265.10bit.mp4", hevcDevice), true);
});
