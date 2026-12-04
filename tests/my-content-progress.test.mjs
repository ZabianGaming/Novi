import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";
import { parseProgressInput, ProgressInputError, resumePosition, listMyContentProgress, saveMyContentProgress } from "../modules/my-content/progress.ts";
import { CollectionStorageError } from "../modules/my-content/collections.ts";
import { myContentCardDetail, progressFraction } from "../app/my-content/my-content-model.ts";

const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
Object.assign(process.env, { SUPABASE_URL: "https://progress.example.test", SUPABASE_SECRET_KEY: "progress-secret", NOVI_SERVER_ID: "family-preview" });
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; for (const name of names) if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; });

function supabase(rows = []) {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); const url = new URL(request.url);
    const body = request.method === "GET" ? null : await request.json().catch(() => null);
    requests.push({ method: request.method, url, body });
    assert.equal(url.origin, "https://progress.example.test");
    if (request.method === "GET") return Response.json(rows);
    return new Response(null, { status: 201 });
  };
  return requests;
}

test("progress input names a My Content video and sane times", () => {
  assert.deepEqual(parseProgressInput({ id: "web:12:0", positionSeconds: 61.5, durationSeconds: 600 }), { id: "web:12:0", positionSeconds: 61.5, durationSeconds: 600, ended: false });
  assert.equal(parseProgressInput({ id: "web:12:0", positionSeconds: 900, durationSeconds: 600, ended: true }).positionSeconds, 600, "never past the end");
  for (const value of [null, [], { id: "12:0", positionSeconds: 1, durationSeconds: 2 }, { id: "web:0:0", positionSeconds: 1, durationSeconds: 2 },
    { id: "web:1:0", positionSeconds: -1, durationSeconds: 2 }, { id: "web:1:0", positionSeconds: 1, durationSeconds: 0 }, { id: "web:1:0", positionSeconds: "1", durationSeconds: 2 }]) {
    assert.throws(() => parseProgressInput(value), ProgressInputError, JSON.stringify(value));
  }
});

test("saving records this person's place, scoped to this server; 90% or the end counts as watched", async () => {
  const requests = supabase();
  assert.deepEqual({ ...await saveMyContentProgress("user-1", { id: "web:12:0", positionSeconds: 125.7, durationSeconds: 600, ended: false }), updatedAt: undefined }, { positionSeconds: 125, durationSeconds: 600, completed: false, updatedAt: undefined });
  const write = requests.at(-1);
  assert.equal(write.method, "POST");
  assert.equal(write.url.searchParams.get("on_conflict"), "server_id,user_id,video_key");
  assert.deepEqual({ ...write.body, updated_at: undefined }, { server_id: "family-preview", user_id: "user-1", video_key: "12:0", position_seconds: 125, duration_seconds: 600, completed: false, updated_at: undefined });
  assert.equal((await saveMyContentProgress("user-1", { id: "web:12:0", positionSeconds: 545, durationSeconds: 600, ended: false })).completed, true);
  assert.equal((await saveMyContentProgress("user-1", { id: "web:12:0", positionSeconds: 10, durationSeconds: 600, ended: true })).completed, true);
  const count = requests.length;
  assert.equal(await saveMyContentProgress("user-1", { id: "web:12:0", positionSeconds: 3, durationSeconds: 600, ended: false }), null, "a few seconds in does not overwrite your place");
  assert.equal(requests.length, count);
});

test("listing returns only this person's places, keyed by item ID", async () => {
  const requests = supabase([{ video_key: "12:0", position_seconds: 125, duration_seconds: 600, completed: false, updated_at: "2026-11-15T00:00:00Z" }]);
  assert.deepEqual(await listMyContentProgress("user-1"), { "web:12:0": { positionSeconds: 125, durationSeconds: 600, completed: false, updatedAt: "2026-11-15T00:00:00Z" } });
  assert.equal(requests[0].url.searchParams.get("server_id"), "eq.family-preview");
  assert.equal(requests[0].url.searchParams.get("user_id"), "eq.user-1");
});

test("resume picks up unfinished videos only", () => {
  assert.equal(resumePosition({ positionSeconds: 125, completed: false }), 125);
  assert.equal(resumePosition({ positionSeconds: 590, completed: true }), 0);
  assert.equal(resumePosition({ positionSeconds: 2, completed: false }), 0);
  assert.equal(resumePosition(undefined), 0);
});

test("web cards show how far you are, or Watched", () => {
  assert.equal(progressFraction({ positionSeconds: 150, durationSeconds: 600, completed: false }), 0.25);
  assert.equal(progressFraction({ positionSeconds: 600, durationSeconds: 600, completed: true }), null);
  assert.equal(myContentCardDetail({ durationSeconds: 4831, addedAt: null }, { positionSeconds: 725, durationSeconds: 4831, completed: false }), "12:05 of 1:20:31");
  assert.equal(myContentCardDetail({ durationSeconds: 4831, addedAt: null }, { positionSeconds: 4831, durationSeconds: 4831, completed: true }), "Watched · 1:20:31");
  const cards = readFileSync(new URL("../app/my-content/my-content-cards.tsx", import.meta.url), "utf8");
  assert.match(cards, /href=\{myContentWatchHref\(item\.href, from, true\)\}>Start over</);
  const page = readFileSync(new URL("../app/watch/web/[webId]/[fileId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /resumeFromStart=\{startOver\} resumePositionSeconds=\{startOver \? 0 : resumePosition\(saved\)\}/);
  const player = readFileSync(new URL("../app/watch/player.tsx", import.meta.url), "utf8");
  assert.match(player, /saveMyContentProgress\(`web:\$\{webId\}:\$\{fileId\}`, position, progressDuration, ended\)/);
});

function progressRoute(user, save) {
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/my-content/collections": { CollectionStorageError },
    "@/modules/my-content/progress": { parseProgressInput, ProgressInputError, saveMyContentProgress: save },
    "@/modules/http/problem": httpProblem,
  };
  const context = { exports: {}, Response, require: (name) => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/my-content/progress/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports.PUT;
}
const put = (body) => new Request("https://novi.test/api/v1/my-content/progress", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) });

test("the progress route saves for the signed-in person and explains failures", async () => {
  assert.equal((await progressRoute(null, async () => null)(put({}))).status, 401);
  let saved;
  const ok = await progressRoute({ id: "user-1" }, async (userId, input) => { saved = [userId, input]; return { positionSeconds: 60, durationSeconds: 600, completed: false }; })(put({ id: "web:12:0", positionSeconds: 60, durationSeconds: 600 }));
  assert.equal(ok.status, 200);
  assert.equal(saved[0], "user-1");
  assert.equal((await progressRoute({ id: "u" }, async () => null)(put("not json"))).status, 400);
  assert.equal((await progressRoute({ id: "u" }, async () => null)(put({ id: "nope" }))).status, 400);
  assert.equal((await progressRoute({ id: "u" }, async () => null)(put("x".repeat(3000)))).status, 413);
  const missing = await progressRoute({ id: "u" }, async () => { throw new CollectionStorageError(true); })(put({ id: "web:12:0", positionSeconds: 60, durationSeconds: 600 }));
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).detail, /database update/);
});

test("the migration is additive and the monthly cleanup also removes progress for removed videos", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202611140003_custom_video_durations.sql", import.meta.url), "utf8"));
  const sql = await readFile(new URL("../supabase/migrations/202611150001_custom_watch_progress.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_custom_watch_progress)|drop |create or replace function (?!public\.novi_prune_custom_video_durations))/i, "touches nothing else");
  await pg.exec(sql);
  await pg.exec(sql); // re-running is harmless
  const insert = (server, user, key, position = 60, duration = 600) => pg.query("insert into public.novi_custom_watch_progress (server_id, user_id, video_key, position_seconds, duration_seconds) values ($1, $2, $3, $4, $5)", [server, user, key, position, duration]);
  await insert("family-preview", "user-1", "1:0");
  await insert("family-preview", "user-2", "2:0");
  await insert("family-production", "user-1", "2:0");
  for (const [label, values] of [["bad key", ["family-preview", "user-1", "web:1:0"]], ["zero duration", ["family-preview", "user-1", "3:0", 1, 0]], ["blank user", ["family-preview", "", "3:0"]], ["duplicate", ["family-preview", "user-1", "1:0"]]]) {
    await assert.rejects(insert(...values), undefined, label);
  }
  await pg.query("insert into public.novi_custom_video_durations (server_id, video_key, duration_seconds) values ('family-preview', '2:0', 600)");
  const removed = (await pg.query("select public.novi_prune_custom_video_durations('family-preview', array['1:0']) as removed")).rows[0].removed;
  assert.equal(removed, 2, "one runtime and one progress row");
  assert.deepEqual((await pg.query("select server_id, user_id, video_key from public.novi_custom_watch_progress order by 1, 2")).rows, [
    { server_id: "family-preview", user_id: "user-1", video_key: "1:0" }, { server_id: "family-production", user_id: "user-1", video_key: "2:0" },
  ]);
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name = 'novi_custom_watch_progress' and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  const execute = await pg.query("select grantee from information_schema.routine_privileges where routine_name = 'novi_prune_custom_video_durations' and grantee in ('PUBLIC','anon','authenticated')");
  assert.equal(execute.rows.length, 0);
  await pg.close();
});

test("closing a My Content video returns to the page it was opened from", async () => {
  const { myContentReturnHref, myContentWatchHref, standaloneCloseAction } = await import("../app/watch/playback-target.ts");
  const collection = "/my-content/collections/0b5c0f3e-8a51-4e0a-9d6c-6f2f6c1d2a11";
  assert.equal(myContentWatchHref("/watch/web/12/0", collection), `/watch/web/12/0?from=${encodeURIComponent(collection)}`);
  assert.equal(myContentWatchHref("/watch/web/12/0", "/my-content/all", true), "/watch/web/12/0?resume=0&from=%2Fmy-content%2Fall");
  for (const good of ["/my-content", "/my-content/all", collection]) assert.equal(myContentReturnHref(good), good);
  for (const bad of ["/", "https://evil.example/my-content", "//evil.example", "/my-content/../admin", "/my-content/collections/x", null]) assert.equal(myContentReturnHref(bad), null, String(bad));
  assert.equal(myContentWatchHref("/watch/web/12/0", "//evil.example"), "/watch/web/12/0", "an unknown page is dropped");
  assert.equal(standaloneCloseAction(collection, "https://novi.test" + collection, "https://novi.test"), "back");
  const page = readFileSync(new URL("../app/watch/web/[webId]/[fileId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /const returnHref = myContentReturnHref\(query\?\.from\) \?\? "\/my-content";/);
  const player = readFileSync(new URL("../app/watch/player.tsx", import.meta.url), "utf8");
  assert.match(player, /: returnHref \?\? \(webId \? "\/my-content" : "\/"\);/);
  for (const [file, from] of [["all-content.tsx", 'from="/my-content/all"'], ["collection-page.tsx", "const from = `/my-content/collections/${id}`;"]]) {
    assert.ok(readFileSync(new URL(`../app/my-content/${file}`, import.meta.url), "utf8").includes(from), file);
  }
});
