import assert from "node:assert/strict";
import test from "node:test";
import { createSearchCache, memorySearchCacheStore, rateLimitCooldownMs, SEARCH_HIT_MS, SEARCH_MISS_MS, SEARCH_STALE_MS } from "../modules/indexers/search-cache.ts";
import { retryAfterMs } from "../modules/indexers/retry-after.ts";

const rows = [{ title: "Known release", sourceUrl: "magnet:?xt=urn:btih:" + "a".repeat(40) }];
function fixture() {
 let stamp = 1_700_000_000_000, calls = 0;
 const now = () => stamp, store = memorySearchCacheStore(now), cache = createSearchCache(store, now, async () => {});
 const load = async () => { calls++; return rows; };
 return { cache, store, now, load, calls: () => calls, advance: ms => { stamp += ms; } };
}
test("search hits last 30 minutes, empty successes last three, and forced refresh has a one-minute floor", async () => {
 const f = fixture();
 assert.equal((await f.cache("p", "q", f.load)).cache, "live");
 assert.equal((await f.cache("p", "q", f.load, true)).cache, "cached");
 assert.equal(f.calls(), 1);
 f.advance(60_001); assert.equal((await f.cache("p", "q", f.load, true)).cache, "live");
 f.advance(SEARCH_HIT_MS - 1); await f.cache("p", "q", f.load); assert.equal(f.calls(), 2);
 f.advance(2); await f.cache("p", "q", f.load); assert.equal(f.calls(), 3);
 let misses = 0; const empty = async () => { misses++; return []; };
 await f.cache("p", "missing", empty); f.advance(SEARCH_MISS_MS - 1); await f.cache("p", "missing", empty); assert.equal(misses, 1);
 f.advance(2); await f.cache("p", "missing", empty); assert.equal(misses, 2);
});
test("429 cooldowns apply across queries and refresh, honor Retry-After, and back off until success", async () => {
 const f = fixture(); let errors = 0;
 const limited = async () => { errors++; throw { status: 429, retryAfterMs: 900_000 }; };
 const first = await f.cache("p", "q", limited); assert.match(first.error, /429/); assert.equal(first.retryAt, f.now() + 900_000);
 await f.cache("p", "another-title", limited, true); assert.equal(errors, 1);
 f.advance(900_001);
 const second = await f.cache("p", "q", async () => { errors++; throw { status: 429 }; });
 assert.equal(second.retryAt, f.now() + 120_000, "second rate limit doubles the one-minute default cooldown");
 f.advance(120_001); await f.cache("p", "q", f.load);
 f.advance(60_001);
 const reset = await f.cache("p", "q", async () => { throw { status: 429 }; }, true);
 assert.equal(reset.retryAt, f.now() + 60_000, "success resets exponential backoff");
 assert.equal((await f.cache("different-provider", "q", f.load)).cache, "live");
});
test("outages preserve stale results for 24 hours, never cache failures as successful misses, and do not extend their age", async () => {
 const f = fixture(); await f.cache("p", "q", f.load); const checkedAt = f.now();
 f.advance(SEARCH_HIT_MS + 1);
 const failed = await f.cache("p", "q", async () => { throw { status: 503 }; });
 assert.equal(failed.cache, "stale"); assert.deepEqual(failed.results, rows); assert.equal(failed.checkedAt, checkedAt);
 const backoff = await f.cache("p", "q", f.load, true); assert.equal(backoff.cache, "stale"); assert.equal(f.calls(), 1);
 f.advance(SEARCH_STALE_MS);
 const expired = await f.cache("p", "q", async () => { throw { status: 503 }; });
 assert.equal(expired.cache, "unavailable"); assert.deepEqual(expired.results, []);
 const missing = await f.cache("p", "never-succeeded", async () => { throw { status: 503 }; });
 assert.equal(missing.cache, "unavailable");
 assert.equal((await f.cache("p", "never-succeeded", f.load)).cache, "unavailable", "failure is backoff, not a fresh empty success");
});
test("simultaneous callers and separate coordinators share one provider request", async () => {
 const f = fixture(); let release;
 const first = f.cache("p", "q", () => new Promise(resolve => { release = resolve; }));
 await Promise.resolve(); const second = f.cache("p", "q", f.load);
 assert.equal(first, second);
 const other = createSearchCache(f.store, f.now, async () => { release(rows); await first; });
 const third = other("p", "q", f.load);
 assert.deepEqual((await third).results, rows); await second; assert.equal(f.calls(), 0);
});
test("expired owners cannot replace a newer owner's result", async () => {
 const f = fixture(), first = await f.store.claim("p", "q", false);
 f.advance(15_001); const second = await f.store.claim("p", "q", false);
 await f.store.finish("p", "q", second.token, rows, null);
 await f.store.finish("p", "q", first.token, [], null);
 assert.deepEqual((await f.store.claim("p", "q", false)).entry.results, rows);
});
test("Retry-After parses seconds and dates without treating malformed or past dates as valid", () => {
 const now = Date.parse("2026-11-17T12:00:00Z");
 assert.equal(retryAfterMs("120", now), 120_000);
 assert.equal(retryAfterMs("Tue, 17 Nov 2026 12:05:00 GMT", now), 300_000);
 for (const value of [null, "", "bad", "-5", "0", "Tue, 17 Nov 2026 11:00:00 GMT"]) assert.equal(retryAfterMs(value, now), undefined);
});

test("shared-IP rate limits pause briefly, cap at 15 minutes, forget old refusals and cap Retry-After", async () => {
 const f = fixture(); const limited = async () => { throw { status: 429 }; };
 const waits = [];
 for (let i = 0; i < 6; i++) { const result = await f.cache("p", "q" + i, limited); waits.push(result.retryAt - f.now()); f.advance(result.retryAt - f.now() + 1); }
 assert.deepEqual(waits, [60_000, 120_000, 240_000, 480_000, 900_000, 900_000]);
 f.advance(30 * 60_000 + 1);
 const fresh = await f.cache("p", "later", limited);
 assert.equal(fresh.retryAt, f.now() + 60_000, "a refusal half an hour after the last cooldown starts over");
 f.advance(60_001);
 const huge = await f.cache("p", "huge", async () => { throw { status: 429, retryAfterMs: 5 * 60 * 60_000 }; });
 assert.equal(huge.retryAt, f.now() + 60 * 60_000, "Retry-After is honored up to an hour");
 assert.equal(rateLimitCooldownMs(1), 60_000); assert.equal(rateLimitCooldownMs(9), 900_000);
});
