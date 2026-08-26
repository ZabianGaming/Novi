import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const browser = await readFile(new URL("../app/content-browser.tsx", import.meta.url), "utf8");
const titlePage = await readFile(new URL("../app/title/[mediaType]/[tvdbId]/page.tsx", import.meta.url), "utf8");
const books = await readFile(new URL("../app/books/book-ui.tsx", import.meta.url), "utf8");

test("Continue Watching links to contextual details instead of starting playback", () => {
  assert.match(browser, /href=\{continueDetailsHref\(item\)\}/);
  assert.match(browser, /season=\$\{item\.target\.seasonNumber\}.*episode=\$\{item\.target\.episodeNumber\}.*#episode-s/);
  assert.match(browser, /function continueDetailsHref/);
  assert.doesNotMatch(browser, /onClick=\{\(\) => void acquireWatch/);
});

test("title details open and identify the requested continuation episode", () => {
  assert.match(titlePage, /searchParams\?: Promise<\{ season\?: string; episode\?: string \}>/);
  assert.match(titlePage, /open=\{selectedSeason !== null \? season\.seasonNumber === selectedSeason/);
  assert.match(titlePage, /id=\{`episode-s\$\{episode\.seasonNumber\}-e\$\{episode\.episodeNumber\}`\}/);
});

test("Continue Listening remains a semantic book-details link", () => {
  assert.match(books, /title="Continue Listening"/);
  assert.match(books, /href=\{`\/books\/\$\{book\.id\}`\}/);
});
