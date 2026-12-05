import assert from "node:assert/strict";
import { test } from "node:test";
import { posix, win32 } from "node:path";
import { isPathWithinRoot, safeRelativePath } from "../services/library-path.mjs";
import { isSystemPath } from "../services/library-roots.mjs";

test("library containment follows POSIX path semantics", () => {
  assert.equal(isPathWithinRoot("/srv/novi/movies/title.mkv", "/srv/novi", posix), true);
  assert.equal(isPathWithinRoot("/srv/novi-other/title.mkv", "/srv/novi", posix), false);
  assert.equal(safeRelativePath("movies/title.mkv", "/srv/novi", posix), "/srv/novi/movies/title.mkv");
  assert.equal(safeRelativePath("../private/title.mkv", "/srv/novi", posix), null);
});

test("library containment follows Windows drive path semantics", () => {
  assert.equal(isPathWithinRoot("D:\\Novi\\Movies\\Title.mkv", "d:\\novi", win32), true);
  assert.equal(isPathWithinRoot("D:\\Novi Other\\Title.mkv", "D:\\Novi", win32), false);
  assert.equal(safeRelativePath("Movies\\Title.mkv", "D:\\Novi", win32), "D:\\Novi\\Movies\\Title.mkv");
  assert.equal(safeRelativePath("..\\Private\\Title.mkv", "D:\\Novi", win32), null);
  assert.equal(safeRelativePath("C:\\Windows\\file.mkv", "D:\\Novi", win32), null);
});

test("library containment supports Windows UNC shares", () => {
  const root = "\\\\media-server\\library\\Novi";
  assert.equal(safeRelativePath("TV\\Series\\episode.mkv", root, win32), "\\\\media-server\\library\\Novi\\TV\\Series\\episode.mkv");
  assert.equal(safeRelativePath("..\\Other\\file.mkv", root, win32), null);
});

test("Windows system directories are refused without refusing media drives", () => {
  const options = {
    pathApi: win32,
    platform: "win32",
    environment: {
      SystemRoot: "C:\\Windows",
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      ProgramData: "C:\\ProgramData",
    },
  };
  assert.equal(isSystemPath("C:\\Windows\\Temp", options), true);
  assert.equal(isSystemPath("C:\\Program Files\\Novi", options), true);
  assert.equal(isSystemPath("D:\\", options), true);
  assert.equal(isSystemPath("D:\\Media\\Novi", options), false);
  assert.equal(isSystemPath("\\\\media-server\\library", options), false);
});
