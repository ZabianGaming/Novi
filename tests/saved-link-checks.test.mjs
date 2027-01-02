import assert from "node:assert/strict";
import { test } from "node:test";
import { createLinkHistoryTask, createSavedLinkCheckTask } from "../modules/maintenance/saved-link-checks.ts";
import { handleCurationRequest } from "../Curator/torrent-curation-server.mjs";

const signal = new AbortController().signal;
const movie = tvdb_id => ({ media_type: "movie", tvdb_id }), show = tvdb_id => ({ media_type: "series", tvdb_id });
function sources(titles, { broken = [], account = "a" } = {}) {
  const checked = [];
  return { checked, account: async () => account, prune: async () => ({ changes: 2, titles: 1, more: false }),
    due: async (_account, limit) => titles.filter(title => !checked.includes(title.tvdb_id)).slice(0, limit),
    check: async (_account, title) => { if (broken.includes(title.tvdb_id)) throw new Error("gone"); checked.push(title.tvdb_id); } };
}
async function finish(task) {
  const batches = [];
  for (let cursor = null; batches.length < 20;) {
    const batch = await task.run({ cursor, signal, limit: task.batchLimit });
    batches.push(batch);
    if (batch.outcome !== "more") return batches;
    cursor = batch.cursor;
  }
  throw new Error("The task never finished.");
}

test("the nightly check takes one show or a few movies per batch, and passes over a title it cannot read", async () => {
  const source = sources([movie(1), movie(2), show(3), movie(4), movie(5), movie(6), movie(7), movie(8)], { broken: [2] });
  const batches = await finish(createSavedLinkCheckTask(source));
  assert.deepEqual(source.checked, [1, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(batches.at(-1), { outcome: "done", result: { checked: 7, failed: 1 } });
  assert.equal(batches.length, 5, "movies 1-2, the show, movies 4-7, movie 8, then nothing left");
});

test("link maintenance is skipped without TorBox, and history is pruned in one pass", async () => {
  for (const create of [createSavedLinkCheckTask, createLinkHistoryTask]) assert.equal((await create(sources([], { account: null })).run({ cursor: null, signal, limit: 4 })).outcome, "skipped");
  assert.deepEqual((await finish(createLinkHistoryTask(sources([])))).at(-1), { outcome: "done", result: { changes: 2, titles: 1 } });
});

test("the Curator's local service answers the same saved titles requests", async () => {
  const keys = ["TORBOX_API_KEY", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"], before = keys.map(key => process.env[key]);
  Object.assign(process.env, { TORBOX_API_KEY: "test", SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test", NOVI_SERVER_ID: "home" });
  try {
    const post = body => handleCurationRequest(new Request("http://127.0.0.1/api/v1/admin/saved-titles", { method: "POST", body: JSON.stringify(body) }));
    const response = await post({ action: "find", mediaType: "series", tvdbId: 1, seasons: [0] });
    assert.deepEqual([response.status, (await response.json()).detail], [400, "Choose valid seasons."]);
    assert.equal((await handleCurationRequest(new Request("http://127.0.0.1/api/v1/admin/saved-titles?type=book"))).status, 400);
    assert.equal((await handleCurationRequest(new Request("http://127.0.0.1/api/v1/admin/saved-titles", { method: "DELETE" }))).status, 405);
  } finally { keys.forEach((key, index) => { if (before[index] === undefined) delete process.env[key]; else process.env[key] = before[index]; }); }
});
