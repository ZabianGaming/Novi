import assert from "node:assert/strict";
import { test } from "node:test";
import { PlaybackSessionRequestError } from "../app/watch/session-request.ts";



test("unsupported and unauthorized session requests stop instead of looping through compatibility", () => {
  for (const status of [400, 401, 403, 404, 409]) assert.equal(new PlaybackSessionRequestError(status, "Choose external subtitles.").canUseCompatibilityFallback, false);
  assert.equal(new PlaybackSessionRequestError(503, "Worker unavailable").canUseCompatibilityFallback, true);
  assert.match(new PlaybackSessionRequestError(409, { unsafe: "not a message" }).message, /Close the player/);
});











