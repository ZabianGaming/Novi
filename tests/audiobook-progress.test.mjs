import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";

const root = await mkdtemp(join(tmpdir(), "novi-audiobook-progress-"));
const database = createLocalD1(join(root, "novi.sqlite3"));
globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
const { listProgress, saveProgress } = await import("../modules/audiobooks/store.ts");

after(async () => {
  database.close();
  delete globalThis.__NOVI_RUNTIME_BINDINGS__;
  await rm(root, { recursive: true, force: true });
});

test("audiobook progress round-trips the exact resume position", async () => {
  const userId = "listener";
  await saveProgress(userId, {
    bookId: "OL17590212W",
    title: "The Subtle Art of Not Giving a F-ck",
    author: "Mark Manson",
    coverUrl: null,
    assetId: "61b26525-8c60-4aba-8511-a1ac54cba865",
    chapterIndex: 0,
    positionSeconds: 812.75,
    totalPositionSeconds: 812.75,
    durationSeconds: 4859.455,
    playbackRate: 1.5,
    completed: false,
  });

  const [progress] = await listProgress(userId, "OL17590212W");
  assert.equal(progress.positionSeconds, 812.75);
  assert.equal(progress.totalPositionSeconds, 812.75);
  assert.equal(progress.playbackRate, 1.5);
  assert.equal(progress.completed, false);
});
