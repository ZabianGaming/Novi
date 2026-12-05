import "./fixtures/register.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { supabaseFixture } from "./fixtures/supabase.mjs";

const supabase = await supabaseFixture();
const restore = supabase.install();
const { listProgress, saveProgress } = await import("../modules/audiobooks/store.ts");

after(async () => { restore(); await supabase.close(); });

test("audiobook progress round-trips the exact resume position", async () => {
  const userId = "33333333-3333-4333-8333-333333333333";
  await supabase.addUser(userId);
  await supabase.as(userId, () => saveProgress(userId, {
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
  }));

  const [progress] = await supabase.as(userId, () => listProgress(userId, "OL17590212W"));
  assert.equal(progress.positionSeconds, 812.75);
  assert.equal(progress.totalPositionSeconds, 812.75);
  assert.equal(progress.playbackRate, 1.5);
  assert.equal(progress.completed, false);
});
