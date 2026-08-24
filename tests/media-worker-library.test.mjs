import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { safeRelativePath } from "../services/library-path.mjs";

const root = resolve("/srv/novi");

test("a rendered relative path resolves under the library root", () => {
  assert.equal(safeRelativePath("movies/Dune (2021)/Dune (2021).mkv", root), resolve(root, "movies/Dune (2021)/Dune (2021).mkv"));
});

test("traversal is refused even though the web app already validated it", () => {
  assert.equal(safeRelativePath("../../etc/passwd", root), null);
  assert.equal(safeRelativePath("movies/../../etc/passwd", root), null);
});

test("an absolute path is refused", () => {
  assert.equal(safeRelativePath("/etc/passwd", root), null);
});

test("an empty or non-string path is refused", () => {
  assert.equal(safeRelativePath("", root), null);
  assert.equal(safeRelativePath(null, root), null);
  assert.equal(safeRelativePath(42, root), null);
});

test("a path that merely shares a prefix with the root is refused", () => {
  assert.equal(safeRelativePath("../novi-other/file.mkv", root), null);
});
