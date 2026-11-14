import assert from "node:assert/strict";
import test from "node:test";
import { PROGRESS_KEY } from "../modules/playback/progress-record.ts";

test("progress keys accept movie and series episode keys only", () => {
  for (const key of ["movie:42", "series:7:s1:e2", "series:7:s0:e10"]) assert.equal(PROGRESS_KEY.test(key), true, key);
  for (const key of ["movie:", "movie:d", "series:7:s1", "series:d:sd:ed", "book:OL1W", "movie:42 ", " movie:42"]) assert.equal(PROGRESS_KEY.test(key), false, key);
});
