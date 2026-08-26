import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_LIBRARY_LAYOUT, LayoutError, renderLibraryPath, validateLayout } from "../modules/library/layout.ts";

const movie = { mediaType: "movie", title: "Dune", year: "2021", tvdbId: 1, sourceFileName: "Dune.2021.2160p.mkv" };
const episode = { mediaType: "series", title: "Severance", year: "2022", season: 2, episode: 7, episodeTitle: "Chikhai Bardo", tvdbId: 2, sourceFileName: "sev.s02e07.MKV" };
const audiobook = { mediaType: "audiobook", title: "Project Hail Mary", author: "Andy Weir", chapter: 7, chapterTitle: "The Visitor", sourceFileName: "track07.MP3" };

test("a movie renders into a human-readable folder and file", () => {
  assert.equal(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, movie), "Dune (2021)/Dune (2021).mkv");
});

test("an episode zero-pads season and episode numbers", () => {
  assert.equal(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, episode), "Severance (2022)/Season 02/Severance - S02E07 - Chikhai Bardo.mkv");
});

test("an audiobook uses an author-title folder and zero-padded chapter name", () => {
  assert.equal(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, audiobook), "Andy Weir - Project Hail Mary/007 - The Visitor.mp3");
});

test("tokens in a configured media folder are rendered", () => {
  const layout = structuredClone(DEFAULT_LIBRARY_LAYOUT);
  layout.audiobook.folder = "{Author} - {Title}";
  layout.audiobook.template = "{Chapter:000} - {ChapterTitle}{ext}";
  assert.equal(renderLibraryPath(layout, audiobook), "Andy Weir - Project Hail Mary/007 - The Visitor.mp3");
});

test("the source extension is lowercased, and defaults when absent", () => {
  assert.match(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, sourceFileName: "Dune.MKV" }), /\.mkv$/);
  assert.match(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, sourceFileName: "noextension" }), /\.bin$/);
});

test("separators inside a token value cannot create new directories", () => {
  const path = renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, title: "A/B\\C" });
  assert.equal(path.split("/").length, 2);
  assert.match(path, /A-B-C/);
});

test("traversal inside a token value cannot escape the library", () => {
  const path = renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, title: "../../etc/passwd" });
  assert.ok(!path.split("/").includes(".."));
  assert.ok(path.endsWith(".mkv"));
});

test("a template whose every token is unknown produces no usable name", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "{Nope}/{Nope}" } };
  assert.throws(() => renderLibraryPath(layout, movie), LayoutError);
});

test("a windows reserved device name is given a safe suffix", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "{Title}/{Title}{ext}" } };
  assert.equal(renderLibraryPath(layout, { ...movie, title: "CON" }), "movies/CON_/CON_.mkv");
});

test("an over-long segment is clamped to 200 characters", () => {
  const path = renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, title: "x".repeat(400) });
  for (const segment of path.split("/")) assert.ok(segment.length <= 200, `segment too long: ${segment.length}`);
});

test("an unknown token renders empty rather than leaking its source text", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "{Title}{Nope}{ext}" } };
  assert.equal(renderLibraryPath(layout, movie), "movies/Dune.mkv");
});

test("validateLayout rejects an absolute or escaping folder", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "/etc", template: "{Title}{ext}" } }), LayoutError);
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "../out", template: "{Title}{ext}" } }), LayoutError);
});

test("validateLayout rejects a template deeper than eight segments", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "a/b/c/d/e/f/g/h/i/{Title}{ext}" } }), LayoutError);
});

test("validateLayout rejects an empty template and a missing media type", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "" } }), LayoutError);
  assert.throws(() => validateLayout({ movie: DEFAULT_LIBRARY_LAYOUT.movie }), LayoutError);
});

test("validateLayout returns the defaults unchanged", () => {
  assert.deepEqual(validateLayout(DEFAULT_LIBRARY_LAYOUT), DEFAULT_LIBRARY_LAYOUT);
});

test("a layout rule carries a base and the defaults leave it empty", () => {
  assert.equal(DEFAULT_LIBRARY_LAYOUT.movie.base, "");
  assert.equal(DEFAULT_LIBRARY_LAYOUT.series.base, "");
  assert.equal(DEFAULT_LIBRARY_LAYOUT.audiobook.base, "");
});

test("a base survives validation unchanged and is trimmed", () => {
  const layout = validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "  /mnt/media/films  ", folder: "movies", template: "{Title}/{Title}{ext}" } });
  assert.equal(layout.movie.base, "/mnt/media/films");
});

test("a Windows drive or UNC share can be a library base", () => {
  const drive = validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "D:\\Media\\Films", folder: "movies", template: "{Title}/{Title}{ext}" } });
  const share = validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "\\\\media-server\\library", folder: "movies", template: "{Title}/{Title}{ext}" } });
  assert.equal(drive.movie.base, "D:\\Media\\Films");
  assert.equal(share.movie.base, "\\\\media-server\\library");
});

test("a base never leaks into the rendered path, which stays relative", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "/mnt/media/films", folder: "movies", template: "{Title}{ext}" } };
  const path = renderLibraryPath(layout, movie);
  assert.equal(path, "movies/Dune.mkv");
  assert.ok(!path.startsWith("/"));
});

test("a relative base is refused at save time", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "media/films", folder: "movies", template: "{Title}{ext}" } }), LayoutError);
});
