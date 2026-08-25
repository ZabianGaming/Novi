import assert from "node:assert/strict";
import { test } from "node:test";
import { isUpcomingRelease, releaseLabel } from "../modules/tvdb/release.ts";

const now = new Date("2026-08-25T17:00:00Z");

test("exact release dates distinguish future, today, and released content", () => {
  assert.equal(isUpcomingRelease({ releaseDate: "2026-08-26" }, now), true);
  assert.equal(isUpcomingRelease({ releaseDate: "2026-08-25" }, now), false);
  assert.equal(isUpcomingRelease({ releaseDate: "2026-08-24" }, now), false);
});

test("a future year is a conservative fallback when no date exists", () => {
  assert.equal(isUpcomingRelease({ year: "2027" }, now), true);
  assert.equal(isUpcomingRelease({ year: "2026" }, now), false);
  assert.equal(isUpcomingRelease({}, now), false);
});

test("release labels are stable calendar dates", () => {
  assert.match(releaseLabel("2027-03-05"), /2027/);
  assert.equal(releaseLabel("soon"), null);
});
