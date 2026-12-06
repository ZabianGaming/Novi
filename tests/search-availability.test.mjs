import assert from "node:assert/strict";
import test from "node:test";
import { describeWait, explainEmptySearch } from "../modules/acquisition/search-availability.ts";

const now = 1_700_000_000_000;
const ok = id => ({ id, name: id, status: "ok", resultCount: 0 });
const busy = (id, retryInMs) => ({ id, name: id, status: "failed", resultCount: 0, reason: "Provider is cooling down after a rate limit.", ...(retryInMs ? { retryAt: now + retryInMs } : {}) });

test("an empty search with every source answering says the title was not found", () => {
 const result = explainEmptySearch([ok("torrentio"), ok("limetorrents")], now);
 assert.equal(result.code, "no_acquisition_candidate"); assert.equal(result.status, 404); assert.equal(result.retryAfter, undefined);
 assert.match(result.message, /searched all of its sources and none had a playable copy/);
});

test("busy sources produce a temporary, timed explanation instead of 'nothing found'", () => {
 const some = explainEmptySearch([busy("torrentio", 60_000), busy("thepiratebay", 120_000), ok("isohunt2")], now);
 assert.equal(some.code, "search_sources_busy"); assert.equal(some.status, 503);
 assert.equal(some.retryAfter, 120, "wait until every busy source can be searched again");
 assert.match(some.message, /temporarily busy \(2 of 3 didn't answer\)/); assert.match(some.message, /Try again in about 2 minutes\./);
 const all = explainEmptySearch([busy("torrentio", 20_000), busy("limetorrents")], now);
 assert.equal(all.retryAfter, 20); assert.match(all.message, /^None of Novi's search sources could be reached just now/);
 assert.match(all.message, /Nothing is wrong with your device\. Try again in about 30 seconds\./);
 assert.equal(explainEmptySearch([busy("a")], now).retryAfter, 30, "unknown retry times suggest 30 seconds");
 assert.equal(explainEmptySearch([busy("a", 4 * 3_600_000)], now).retryAfter, 900, "suggested waits are capped at 15 minutes");
});

test("wait descriptions read naturally", () => {
 assert.equal(describeWait(10), "in about 30 seconds"); assert.equal(describeWait(75), "in about a minute"); assert.equal(describeWait(181), "in about 4 minutes");
});
