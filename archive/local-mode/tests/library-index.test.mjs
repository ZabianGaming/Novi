import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LibraryIndex } from "../services/library-index.mjs";

test("library index persists a sorted inventory and reconciles watcher changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-index-root-")); const snapshots = await mkdtemp(join(tmpdir(), "novi-index-state-")); const index = new LibraryIndex(snapshots, { debounceMs: 20, reconcileMs: 60_000 });
  try { await mkdir(join(root, "Movie")); await writeFile(join(root, "Movie", "movie.mkv"), "media"); assert.deepEqual((await index.files(root)).map((file) => file.relativePath), ["Movie/movie.mkv"]); await writeFile(join(root, "Movie", "extra.srt"), "subtitle"); await new Promise((resolveWait) => setTimeout(resolveWait, 100)); assert.deepEqual((await index.files(root)).map((file) => file.relativePath), ["Movie/extra.srt", "Movie/movie.mkv"]); assert.equal(index.status()[0].warnings.length, 0); }
  finally { index.close(); await rm(root, { recursive: true, force: true }); await rm(snapshots, { recursive: true, force: true }); }
});
test("library scans fail instead of publishing a silently truncated inventory", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-index-limit-")); const snapshots = await mkdtemp(join(tmpdir(), "novi-index-state-")); const index = new LibraryIndex(snapshots, { maxEntries: 1 });
  try { await writeFile(join(root, "one.mkv"), "1"); await writeFile(join(root, "two.mkv"), "2"); await assert.rejects(index.files(root), /safe limit/); } finally { index.close(); await rm(root, { recursive: true, force: true }); await rm(snapshots, { recursive: true, force: true }); }
});
test("cached library reads return the durable snapshot before a reconciliation finishes", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-index-cached-root-")); const snapshots = await mkdtemp(join(tmpdir(), "novi-index-cached-state-"));
  const initial = new LibraryIndex(snapshots, { debounceMs: 20, reconcileMs: 60_000 });
  try { await writeFile(join(root, "indexed.mkv"), "media"); await initial.files(root); } finally { initial.close(); }
  await writeFile(join(root, "new.mkv"), "media");
  const restored = new LibraryIndex(snapshots, { debounceMs: 20, reconcileMs: 60_000 });
  try {
    assert.deepEqual((await restored.cachedFiles(root)).map((file) => file.relativePath), ["indexed.mkv"]);
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    assert.deepEqual((await restored.files(root)).map((file) => file.relativePath), ["indexed.mkv", "new.mkv"]);
  } finally { restored.close(); await rm(root, { recursive: true, force: true }); await rm(snapshots, { recursive: true, force: true }); }
});
