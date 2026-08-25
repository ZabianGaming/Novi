import assert from "node:assert/strict";
import test from "node:test";
import { hasPlausibleMediaIntent, hasUnsafePayloadMarker } from "../modules/acquisition/release-match.ts";

test("single-word movie titles do not match instructional companion content", () => {
  assert.equal(hasPlausibleMediaIntent("Learn to Draw Disney&#039;s Moana - Learn to Draw Moana, Maui, and Other Favorites", "Moana", "movie", "2026"), false);
});

test("ordinary movie release names remain flexible", () => {
  assert.equal(hasPlausibleMediaIntent("Moana.2026.1080p.WEB-DL.H264.AAC.mp4", "Moana", "movie", "2026"), true);
  assert.equal(hasPlausibleMediaIntent("Moana 2026", "Moana", "movie", "2026"), true);
  assert.equal(hasPlausibleMediaIntent("Moana", "Moana", "movie", null), true);
});

test("metadata-addressed Torrentio matches still reject obvious extras", () => {
  assert.equal(hasPlausibleMediaIntent("Moana", "Moana", "movie", "2026", "torrentio"), true);
  assert.equal(hasPlausibleMediaIntent("Moana Original Soundtrack", "Moana", "movie", "2026", "torrentio"), false);
});

test("auxiliary wording is allowed when it belongs to the actual title", () => {
  assert.equal(hasPlausibleMediaIntent("How to Draw a Perfect Circle 2026 1080p WEB-DL", "How to Draw a Perfect Circle", "movie", "2026"), true);
});

test("executable payloads disguised as movie releases are rejected", () => {
  assert.equal(hasPlausibleMediaIntent("Moana 2026 1080p HD X264 exe", "Moana", "movie", "2026"), false);
  assert.equal(hasPlausibleMediaIntent("Moana.2026.1080p.HD.X264.scr", "Moana", "movie", "2026"), false);
  assert.equal(hasUnsafePayloadMarker("Moana (2026) ENGSubs EZTV.exe"), true);
  assert.equal(hasUnsafePayloadMarker("Moana.2026.1080p.WEB-DL.H264.mkv"), false);
});
