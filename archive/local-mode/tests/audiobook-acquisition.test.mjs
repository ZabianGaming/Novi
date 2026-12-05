import assert from "node:assert/strict";
import { test } from "node:test";
import { audiobookDownloadMatchScore } from "../modules/audiobooks/matching.ts";

function download(name, files, ready = true) {
  return { id: 1, name, state: ready ? "completed" : "downloading", progress: ready ? 1 : .5, size: null, ready, cached: ready, files: files.map((fileName, id) => ({ id, name: fileName, size: null, mediaType: "audio/mpeg", streamable: true })) };
}

test("a ready cached audiobook can never overcome a different title", () => {
  const atomic = download("4298cee62cf4bb7d944b3c98d3c65ba75fdd3193", ["Atomic Habits.mp3"]);
  assert.equal(audiobookDownloadMatchScore(atomic, "Rich Dad, Poor Dad", "Robert T. Kiyosaki"), -1);
  assert.equal(audiobookDownloadMatchScore(atomic, "Harry Potter and the Philosopher's Stone", "J. K. Rowling"), -1);
});

test("an exact audiobook filename matches even when TorBox names the job by hash", () => {
  const atomic = download("4298cee62cf4bb7d944b3c98d3c65ba75fdd3193", ["Atomic Habits.mp3"]);
  assert.ok(audiobookDownloadMatchScore(atomic, "Atomic Habits", "James Clear") > 0);
});

test("multi-file audiobook matching considers chapter filenames but still requires title identity", () => {
  const release = download("download", ["Project Hail Mary - 001.mp3", "Project Hail Mary - 002.mp3"]);
  assert.ok(audiobookDownloadMatchScore(release, "Project Hail Mary", "Andy Weir") > 0);
  assert.equal(audiobookDownloadMatchScore(release, "The Martian", "Andy Weir"), -1);
});
