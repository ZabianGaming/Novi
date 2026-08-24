import assert from "node:assert/strict";
import { test } from "node:test";
import { playbackSearchParams } from "../modules/playback/href.ts";

const context = { tvdbId: 7, mediaType: "series", name: "Show", year: "2020", seasonNumber: 1, episodeNumber: 2 };

test("a normal play link carries no resume override", () => {
  const parameters = playbackSearchParams(context, {});
  assert.equal(parameters.get("resume"), null);
  assert.equal(parameters.get("tvdbId"), "7");
  assert.equal(parameters.get("season"), "1");
});

test("starting over is expressed as resume=0", () => {
  assert.equal(playbackSearchParams(context, { resume: false }).get("resume"), "0");
});

test("explicitly resuming is the same as the default and stays out of the link", () => {
  assert.equal(playbackSearchParams(context, { resume: true }).get("resume"), null);
});

test("optional context fields are omitted rather than sent empty", () => {
  const parameters = playbackSearchParams({ tvdbId: 7, mediaType: "movie", name: "Film", year: null }, {});
  assert.equal(parameters.get("year"), null);
  assert.equal(parameters.get("season"), null);
  assert.equal(parameters.get("episodeName"), null);
});
