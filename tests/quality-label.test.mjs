import assert from "node:assert/strict";
import { test } from "node:test";
import { audioLabel, codecLabel, describeQuality, resolutionHint, resolutionLabel, sourceResolution } from "../modules/library/quality.ts";

test("heights map to the labels people actually recognize", () => {
  assert.equal(resolutionLabel(2160), "2160p");
  assert.equal(resolutionLabel(1440), "1440p");
  assert.equal(resolutionLabel(1080), "1080p");
  assert.equal(resolutionLabel(720), "720p");
  assert.equal(resolutionLabel(576), "576p");
  assert.equal(resolutionLabel(480), "480p");
});

test("a slightly-off height snaps to the nearest standard label", () => {
  assert.equal(resolutionLabel(1076), "1080p");
  assert.equal(resolutionLabel(2076), "2160p");
  assert.equal(resolutionLabel(816), "720p");
});

test("an unrecognizable height is reported honestly rather than rounded away", () => {
  assert.equal(resolutionLabel(240), "240p");
  assert.equal(resolutionLabel(null), undefined);
  assert.equal(resolutionLabel(undefined), undefined);
  assert.equal(resolutionLabel(0), undefined);
});

test("codec names are shown the way a viewer would say them", () => {
  assert.equal(codecLabel("h264"), "H.264");
  assert.equal(codecLabel("hevc"), "HEVC");
  assert.equal(codecLabel("h265"), "HEVC");
  assert.equal(codecLabel("av1"), "AV1");
  assert.equal(codecLabel("vp9"), "VP9");
  assert.equal(codecLabel("mpeg4"), "MPEG4");
  assert.equal(codecLabel(null), undefined);
  assert.equal(codecLabel(""), undefined);
});

test("channel counts become familiar layouts", () => {
  assert.equal(audioLabel(1), "Mono");
  assert.equal(audioLabel(2), "Stereo");
  assert.equal(audioLabel(6), "5.1");
  assert.equal(audioLabel(8), "7.1");
  assert.equal(audioLabel(3), "3ch");
  assert.equal(audioLabel(null), undefined);
  assert.equal(audioLabel(0), undefined);
});

test("a full probe becomes a complete summary", () => {
  const streams = [
    { codecType: "video", codecName: "h264", width: 1920, height: 1080, channels: null },
    { codecType: "audio", codecName: "eac3", width: null, height: null, channels: 6 },
  ];
  const summary = describeQuality(streams, { size: 4509715660 }, { container: "matroska", duration: 2712 });
  assert.deepEqual(summary, { resolution: "1080p", videoCodec: "H.264", audio: "5.1", sizeBytes: 4509715660, container: "matroska", durationSeconds: 2712 });
});

test("missing probe data is omitted, never guessed", () => {
  assert.deepEqual(describeQuality([], null, null), {});
  const audioOnly = describeQuality([{ codecType: "audio", codecName: "aac", width: null, height: null, channels: 2 }], null, null);
  assert.deepEqual(audioOnly, { audio: "Stereo" });
});

test("the first video stream wins when a file carries cover art as a second one", () => {
  const streams = [
    { codecType: "video", codecName: "hevc", width: 3840, height: 2160, channels: null },
    { codecType: "video", codecName: "mjpeg", width: 600, height: 900, channels: null },
  ];
  const summary = describeQuality(streams, null, null);
  assert.equal(summary.resolution, "2160p");
  assert.equal(summary.videoCodec, "HEVC");
});

test("cropped widescreen frames are labelled by their width class (#9)", () => {
  assert.equal(resolutionLabel(804, 1920), "1080p");
  assert.equal(resolutionLabel(800, 1920), "1080p");
  assert.equal(resolutionLabel(1600, 3840), "2160p");
  assert.equal(resolutionLabel(544, 1280), "720p");
  assert.equal(resolutionLabel(1080, 1440), "1080p", "4:3 keeps its height class");
  assert.equal(describeQuality([{ codecType: "video", codecName: "hevc", width: 3840, height: 1606, channels: null }], null, null).resolution, "2160p");
});

test("file names give a resolution only when no frame size is known", () => {
  assert.equal(resolutionHint("Movie.2020.2160p.WEB-DL.HEVC.mkv"), "2160p");
  assert.equal(resolutionHint("Show S01E01 4K HDR"), "2160p");
  assert.equal(resolutionHint("Show.S01E01.1080i.HDTV"), "1080p");
  assert.equal(resolutionHint("Movie.720p.x264"), "720p");
  assert.equal(resolutionHint("Movie.2020.x264"), undefined);
  assert.deepEqual(sourceResolution([null, { width: 1920, height: 804 }], ["Movie.720p.mkv"]), { label: "1080p", width: 1920, height: 804, basis: "probe" });
  assert.deepEqual(sourceResolution([{ width: null, height: null }], ["Movie.2160p.mkv"]), { label: "2160p", width: null, height: null, basis: "name" });
  assert.equal(sourceResolution([], ["Movie.mkv"]), null);
});
