import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { activeCueText, captionTrackMode, cueText, cueTextAt } from "../app/watch/captions.ts";

test("cue text drops WebVTT markup and decodes entities", () => {
  assert.equal(cueText("<i>Hello</i> <c.yellow>there</c>"), "Hello there");
  assert.equal(cueText("<v Roger>Tom &amp; Jerry &lt;3&gt;</v>"), "Tom & Jerry <3>");
  assert.equal(cueText("Line one\r\n<b>Line two</b>&nbsp;"), "Line one\nLine two");
  assert.equal(cueText("<00:00:01.000>Karaoke"), "Karaoke");
});

test("active cues are joined in order and empty cues are ignored", () => {
  assert.equal(activeCueText(null), "");
  assert.equal(activeCueText([{ text: "First" }, { text: "<i></i>" }, { text: "Second" }]), "First\nSecond");
});

test("cues are chosen from the media clock so short cues are never skipped", () => {
  const cues = [{ startTime: 1, endTime: 1.12, text: "Quick" }, { startTime: 1.12, endTime: 1.2, text: "Quicker" }, { startTime: 1.5, endTime: 3, text: "Long" }, { startTime: 2, endTime: 2.5, text: "<i>Overlap</i>" }];
  assert.equal(cueTextAt(cues, 0.99), "");
  assert.equal(cueTextAt(cues, 1.05), "Quick");
  assert.equal(cueTextAt(cues, 1.12), "Quicker");
  assert.equal(cueTextAt(cues, 1.3), "");
  assert.equal(cueTextAt(cues, 2.1), "Long\nOverlap");
  assert.equal(cueTextAt(null, 2), "");
  assert.equal(cueTextAt(cues, Number.NaN), "");
});

test("captions are drawn by Novi unless the browser owns fullscreen video", () => {
  assert.equal(captionTrackMode(true, false), "hidden");
  assert.equal(captionTrackMode(true, true), "showing");
  assert.equal(captionTrackMode(false, false), "disabled");
  assert.equal(captionTrackMode(false, true), "disabled");
});

test("the web player renders caption text itself instead of native cue painting", async () => {
  const player = await readFile(new URL("../app/watch/player.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(player, /track\.mode = [^;]*"showing"/);
  assert.match(player, /captionTrackMode\(/);
  assert.match(player, /styles\.captions/);
  assert.match(player, /cueTextAt\(/);
  assert.match(player, /requestAnimationFrame\(update\)/);
});
