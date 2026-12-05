import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import * as crypto from "node:crypto";
import * as cache from "../modules/indexers/search-cache.ts";
import { retryAfterMs } from "../modules/indexers/retry-after.ts";
import { searchNativeIndexer } from "../modules/indexers/native.ts";

function load(path, dependencies, environment = {}) {
 const context = { exports: {}, process: { env: environment }, Date, AbortController, AbortSignal, setTimeout, clearTimeout, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 return context.exports;
}
test("federation reuses canonical searches, includes 1337x once through Torrentio, and invalidates changed credentials", async () => {
 const state = { calls: [], claims: [], configured: [], native: [{ id: "torrentio", name: "Torrentio", priority: 1, enabled: true }, { id: "1337x", name: "1337x", priority: 2, enabled: true }] };
 const memory = cache.memorySearchCacheStore();
 const store = { ...memory, claim: (...args) => { state.claims.push(args); return memory.claim(...args); } };
 const coordinator = cache.createSearchCache(store);
 const found = indexer => { state.calls.push(indexer.id); return [{ providerId: indexer.id, providerName: indexer.name, title: "Known", seeders: 1, sourceUrl: "magnet:?xt=urn:btih:" + "a".repeat(40) }]; };
 const api = load("../modules/indexers/search.ts", {
  "node:crypto": crypto,
  "./client.ts": { IndexerClient: class { async search(indexer) { return found(indexer); } }, IndexerClientError: Error },
  "./store.ts": { resolveIndexerConfigurations: async () => state.configured, resolveNativeIndexers: async () => state.native },
  "./native.ts": { searchNativeIndexer: async indexer => found(indexer) },
  "../observability/report-failure.ts": { reportFailure: async () => {} },
  "./search-cache-store.ts": { providerSearchCache: () => coordinator },
 });
 const first = await api.searchConfiguredIndexers("The Hobbit", { imdbId: "tt0903624", mediaType: "movie" });
 assert.deepEqual(state.calls, ["torrentio"]); assert.equal(first.results.length, 1);
 assert.equal(first.providers.find(p => p.id === "1337x").reason, "Included in Torrentio results.");
 const second = await api.searchConfiguredIndexers("The Hobbit Extended", { imdbId: "tt0903624", mediaType: "movie" });
 assert.equal(second.providers[0].cache, "cached"); assert.equal(state.calls.length, 1, "Torrentio's unchanged IMDb request ignores text-only edition suffixes");
 state.native = [{ id: "1337x", name: "1337x", priority: 1, enabled: true }];
 await api.searchConfiguredIndexers("The Hobbit", { imdbId: "tt0903624", mediaType: "movie" });
 assert.equal(state.calls.at(-1), "1337x", "1337x still works independently when Torrentio is disabled");
 state.native = []; state.configured = [{ id: "private", name: "Private", enabled: true, priority: 1, protocol: "torznab", baseUrl: "https://indexer.test/api", apiKey: "old-secret", categories: [], allowPrivateAddress: false }];
 await api.searchConfiguredIndexers("  A   Movie ", {}); await api.searchConfiguredIndexers("a movie", {});
 assert.equal(state.calls.filter(id => id === "private").length, 1);
 state.configured[0].apiKey = "new-secret"; await api.searchConfiguredIndexers("a movie", {});
 assert.equal(state.calls.filter(id => id === "private").length, 2);
 assert.ok(state.claims.every(([provider, query]) => /^[a-f0-9]{64}$/.test(provider) && /^[a-f0-9]{64}$/.test(query)), "no raw queries, endpoints or credentials are persisted as keys");
});

test("shared-store outages use temporary caching, and a failed cache write does not turn a provider success into failure", async () => {
 const state = { calls: [], missing: true, finishFailed: false };
 const client = { rpc(name, body) { state.calls.push({ name, body }); return { abortSignal: async () => {
  if (state.missing) return { data: null, error: { code: "PGRST202" } };
  if (name === "novi_claim_indexer_search") return { data: { state: "fetch", entry: null, token: "shared-token" }, error: null };
  return { data: null, error: state.finishFailed ? { code: "unavailable" } : null };
 } }; } };
 const api = load("../modules/indexers/search-cache-store.ts", {
  "../deployment/server-store.ts": { serverStoreConfigured: () => true }, "../settings/cloud-policy-store.ts": { policyConnection: () => ({ client, serverId: "preview" }) }, "./search-cache.ts": cache,
 }, { SUPABASE_URL: "https://store.test", NOVI_DEPLOYMENT_ENVIRONMENT: "preview" });
 let searches = 0; const found = async () => { searches++; return [{ title: "Known" }]; };
 const search = api.providerSearchCache();
 const first = await search("p", "q", found); assert.equal(first.mode, "temporary");
 await search("p", "q", found); assert.equal(searches, 1); assert.equal(state.calls.length, 1, "missing RPC is not retried on every click");
 const healthy = load("../modules/indexers/search-cache-store.ts", {
  "../deployment/server-store.ts": { serverStoreConfigured: () => true }, "../settings/cloud-policy-store.ts": { policyConnection: () => ({ client, serverId: "another-preview" }) }, "./search-cache.ts": cache,
 }, { SUPABASE_URL: "https://store.test", NOVI_DEPLOYMENT_ENVIRONMENT: "preview" });
 state.missing = false; state.finishFailed = true;
 const outcome = await healthy.providerSearchCache()("p", "q", found);
 assert.equal(outcome.cache, "live"); assert.equal(outcome.error, undefined); assert.equal(outcome.mode, "temporary");
 const finish = state.calls.find(call => call.name === "novi_finish_indexer_search");
 assert.equal(finish.body.p_server, "another-preview"); assert.equal(finish.body.p_prune, false);
});

test("native and configured adapters carry Retry-After from HTTP 429 responses into cache failures", async () => {
 const original = globalThis.fetch;
 const throttled = async () => new Response("Too many requests", { status: 429, headers: { "retry-after": "120" } });
 try {
  globalThis.fetch = throttled;
  await assert.rejects(searchNativeIndexer({ id: "thepiratebay", name: "ThePirateBay" }, { query: "The Hobbit", mediaType: "movie" }), error => error.status === 429 && error.retryAfterMs === 120_000);
 } finally { globalThis.fetch = original; }
 const client = load("../modules/indexers/client.ts", {
  "fast-xml-parser": { XMLParser: class {} },
  "./network-policy.ts": { assertSafeIndexerUrl: url => new URL(url), IndexerPolicyError: class extends Error {} },
  "./retry-after.ts": { retryAfterMs },
 });
 await assert.rejects(new client.IndexerClient(throttled).search({ name: "Private", baseUrl: "https://indexer.test/api", apiKey: "secret", categories: [] }, "The Hobbit"), error => error.status === 429 && error.retryAfterMs === 120_000);
});
