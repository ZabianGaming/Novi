import assert from "node:assert/strict";
import test from "node:test";
import { acceptsPlaybackLanguage } from "../modules/acquisition/release-language.ts";

test("ordinary video rejects explicitly non-English audio", () => {
  assert.equal(acceptsPlaybackLanguage("Moana 2026 CAM x264 [Ukr Dub]"), false);
  assert.equal(acceptsPlaybackLanguage("Movie.2026.Russian.Audio.1080p"), false);
  assert.equal(acceptsPlaybackLanguage("Movie.2026.VOSTFR.1080p"), false);
});

test("ordinary unmarked and explicit English releases remain eligible", () => {
  assert.equal(acceptsPlaybackLanguage("Movie.2026.1080p.WEB-DL.H264"), true);
  assert.equal(acceptsPlaybackLanguage("Movie.2026.English.Dubbed.1080p"), true);
});

test("anime may use Japanese audio as a temporary subtitle-backed fallback", () => {
  assert.equal(acceptsPlaybackLanguage("Anime.S01E02.Japanese.Audio.1080p", true), true);
});
