import assert from "node:assert/strict";
import test from "node:test";
import { acceptsPlaybackLanguage, mayStartInAnotherLanguage } from "../modules/acquisition/release-language.ts";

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

test("unnamed multi-language releases are recognized without misreading titles or subtitles", () => {
  for (const name of ["Special Ops Lioness S02E07 MULTI 1080p WEB X264-HiggsBoson", "Lioness.S02E07.1080p.WEB-DL.DUAL.5.1", "Movie.2026.Dual.Audio.1080p"]) assert.equal(mayStartInAnotherLanguage(name), true, name);
  for (const name of ["Lioness.2023.S02E07.720p.WEB.h264-DiRT", "Movie.2026.MULTI-SUBS.1080p", "Movie.2026.Multi Sub.1080p", "Multiplicity.1996.1080p"]) assert.equal(mayStartInAnotherLanguage(name), false, name);
  assert.equal(mayStartInAnotherLanguage("Dual.Survival.S01E01.1080p", ["Dual Survival"]), false);
  assert.equal(mayStartInAnotherLanguage("Dual.Survival.S01E01.MULTI.1080p", ["Dual Survival"]), true);
});
