import assert from "node:assert/strict";
import { test } from "node:test";
import { itemId } from "../modules/domain/ids.ts";
import { sanitizeActivityDetail } from "../modules/observability/types.ts";

test("branded identifiers reject paths, URLs, and whitespace", () => {
  assert.equal(itemId("item_movie_tvdb_42"), "item_movie_tvdb_42");
  for (const unsafe of ["../movie", "https://provider.invalid/file", "item with spaces", ""]) assert.throws(() => itemId(unsafe));
});

test("activity detail redacts operational secrets and filesystem locations", () => {
  assert.deepEqual(sanitizeActivityDetail({ reason: "ready", sourcePath: "C:\\Media\\Movie.mkv", signedUrl: "https://secret", token: "abc" }), { reason: "ready", sourcePath: "[redacted]", signedUrl: "[redacted]", token: "[redacted]" });
});
