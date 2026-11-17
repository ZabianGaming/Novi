import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

function fixture() {
 const state = { requests: [], data: [], total: 1, error: null };
 const account = "b".repeat(64);
 const client = createClient("https://supabase.fixture.test", "fixture-key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
  state.requests.push({ url: new URL(String(input)), method: init.method, body: init.body ? JSON.parse(init.body) : null });
  if (state.error) return Response.json(state.error, { status: 404 });
  return init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(state.data, { headers: { "content-range": `0-0/${state.total}` } });
 } } });
 const dependencies = { "../settings/cloud-policy-store.ts": { policyConnection: () => ({ client, serverId: "preview-server" }) }, "./version-store.ts": { versionAccountScope: async () => account } };
 const context = { exports: {}, Date, AbortSignal, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/acquisition/saved-media-store.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 return { state, account, api: context.exports };
}

test("manual inventory scopes parent/child queries and pages active torrents without exposing nested identities", async () => {
 const f = fixture(), hash = "a".repeat(40);
 f.state.data = [{ hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: "Movie pack", size: 100, novi_saved_media_versions: [{ id: "private-nested-id" }] }];
 f.state.total = 26;
 const result = await f.api.listSavedMediaSources(1, "Movie_%");
 assert.equal(result.total, 26); assert.equal(result.sources.length, 1);
 assert.deepEqual(Object.keys(result.sources[0]).sort(), ["hash", "magnet", "size", "title"]);
 const url = f.state.requests[0].url;
 assert.equal(url.searchParams.get("server_id"), "eq.preview-server"); assert.equal(url.searchParams.get("account_scope"), `eq.${f.account}`);
 assert.match(url.searchParams.get("select"), /novi_saved_media_versions!inner\(id\)/);
 assert.equal(url.searchParams.get("novi_saved_media_versions.limit"), "1");
 assert.equal(url.searchParams.get("offset"), "25"); assert.equal(url.searchParams.get("limit"), "25");
 assert.equal(url.searchParams.get("title"), "ilike.%Movie\\_\\%%");
 await f.api.listSavedMediaSourceVersions(hash, 2);
 const members = f.state.requests[1].url;
 assert.equal(members.searchParams.get("hash"), `eq.${hash}`); assert.equal(members.searchParams.get("offset"), "100");
 assert.equal(members.searchParams.get("server_id"), "eq.preview-server"); assert.equal(members.searchParams.get("account_scope"), `eq.${f.account}`);
});

test("named default writes are atomic scoped RPCs; missing migration fails without saving an edition instead", async () => {
 const f = fixture(), id = "11111111-1111-1111-1111-111111111111", target = { mediaType: "movie", tvdbId: 7 };
 await f.api.setSavedMediaDefault(target, null, id);
 const request = f.state.requests[0];
 assert.equal(request.url.pathname, "/rest/v1/rpc/novi_set_saved_media_default");
 assert.deepEqual(request.body, { p_server: "preview-server", p_account: f.account, p_media_type: "movie", p_tvdb_id: 7, p_version: id, p_edition: null });
 f.state.error = { code: "PGRST202", message: "Function missing" };
 await assert.rejects(f.api.setSavedMediaDefault(target, null, id), /202611160003/);
 await assert.rejects(f.api.saveMediaBatch({}, [], true), /202611160003/);
 assert.equal(f.state.requests.at(-1).url.pathname, "/rest/v1/rpc/novi_save_media_default_versions");
 assert.equal(f.state.requests.length, 3, "no fallback writes silently change the edition preference");
});

test("editing changes metadata only and removal stays scoped to saved mappings, never provider/source records", async () => {
 const f = fixture(), id = "11111111-1111-1111-1111-111111111111", hash = "a".repeat(40);
 f.state.data = { id };
 await f.api.editSavedMedia({ mediaType: "movie", tvdbId: 7 }, id, "Extended", "extended");
 const edit = f.state.requests[0]; assert.equal(edit.method, "PATCH");
 assert.deepEqual(Object.keys(edit.body).sort(), ["edition", "label", "updated_at"]);
 for (const [name, value] of Object.entries({ server_id: "eq.preview-server", account_scope: `eq.${f.account}`, id: `eq.${id}`, tvdb_id: "eq.7", media_type: "eq.movie" })) assert.equal(edit.url.searchParams.get(name), value);
 await f.api.removeSavedMediaSource(hash);
 const removed = f.state.requests[1]; assert.equal(removed.method, "DELETE"); assert.equal(removed.url.pathname, "/rest/v1/novi_saved_media_versions");
 assert.equal(removed.url.searchParams.get("hash"), `eq.${hash}`); assert.equal(removed.url.searchParams.get("account_scope"), `eq.${f.account}`); assert.equal(removed.url.searchParams.get("server_id"), "eq.preview-server");
 f.state.data = null;
 await assert.rejects(f.api.editSavedMedia({ mediaType: "movie", tvdbId: 7 }, id, "Changed", "extended"), error => error.status === 404);
});
