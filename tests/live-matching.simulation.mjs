import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { selectBestRelease, isRelevantRelease } from "../modules/acquisition/release-selection.ts";
import { rankBrowserCandidates } from "../modules/acquisition/playback-profile.ts";
import { nativeIndexerDefaults, searchNativeIndexer } from "../modules/indexers/native.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REQUEST_SPACING_MS = 1_000;
const cacheDirectory = new URL("../.novi/matching-simulations/cache/", import.meta.url);
const reportUrl = new URL("../.novi/matching-simulations/latest.json", import.meta.url);
const scenarios = JSON.parse(await readFile(new URL("./fixtures/live-matching-scenarios.json", import.meta.url), "utf8"));
const profiles = new Map(BUILT_IN_SEARCH_PROFILES.map((profile) => [profile.id, profile]));
const providers = new Map(nativeIndexerDefaults.map((provider) => [provider.id, provider]));
const refresh = process.env.NOVI_LIVE_MATCHING_REFRESH === "1";

test("live indexer matching simulation", { timeout: 180_000 }, async () => {
  await mkdir(cacheDirectory, { recursive: true });
  const report = { generatedAt: new Date().toISOString(), refresh, networkRequests: 0, scenarios: [] };
  let lastRequestAt = 0;

  for (const scenario of scenarios) {
    const cacheUrl = new URL(`${safeName(scenario.name)}.json`, cacheDirectory);
    let snapshot = !refresh ? await readSnapshot(cacheUrl) : null;
    if (!snapshot) {
      const results = []; const providerResults = [];
      for (const providerId of scenario.providers) {
        const provider = providers.get(providerId);
        if (!provider) { providerResults.push({ id: providerId, status: "failed", reason: "Unknown provider" }); continue; }
        const remaining = REQUEST_SPACING_MS - (Date.now() - lastRequestAt);
        if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
        lastRequestAt = Date.now(); report.networkRequests += 1;
        try {
          const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 10_000);
          const found = await searchNativeIndexer(provider, { query: scenario.request.query, imdbId: scenario.request.imdbId, mediaType: scenario.request.mediaType, season: scenario.request.season, episode: scenario.request.episode }, controller.signal).finally(() => clearTimeout(timeout));
          results.push(...found); providerResults.push({ id: providerId, status: "ok", resultCount: found.length });
        } catch (error) { providerResults.push({ id: providerId, status: "failed", resultCount: 0, reason: error instanceof Error ? error.message : "Search failed" }); }
      }
      snapshot = { capturedAt: new Date().toISOString(), providers: providerResults, results: results.map(sanitizeResult) };
      await writeFile(cacheUrl, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    }

    const candidates = snapshot.results.map(restoreResult);
    const profile = profiles.get(scenario.profile);
    assert.ok(profile, `Unknown profile ${scenario.profile}`);
    const eligible = candidates.filter((candidate) => isRelevantRelease(candidate, scenario.request));
    const selected = selectBestRelease(candidates, scenario.request, profile);
    const ranked = rankBrowserCandidates(eligible, profile, { isAnime: scenario.request.isAnime }).slice(0, 5);
    const providersReturnedCandidates = snapshot.providers.some((provider) => provider.status === "ok" && provider.resultCount > 0);
    const status = selected || scenario.allowNoSelection && providersReturnedCandidates && !eligible.length ? "pass" : providersReturnedCandidates ? "fail" : "inconclusive";
    report.scenarios.push({
      name: scenario.name,
      status,
      profile: scenario.profile,
      source: snapshot.capturedAt && Date.now() - Date.parse(snapshot.capturedAt) < 5_000 ? "live" : "cache",
      providers: snapshot.providers,
      candidateCount: candidates.length,
      eligibleCount: eligible.length,
      selected: selected ? publicResult(selected) : null,
      topEligible: ranked.map(publicResult),
      rejectedSample: candidates.filter((candidate) => !isRelevantRelease(candidate, scenario.request)).slice(0, 5).map(publicResult),
    });
    process.stdout.write(`${status.toUpperCase()} ${scenario.name}: ${selected?.title || "no eligible release"}\n`);
  }

  await mkdir(new URL("./", reportUrl), { recursive: true });
  await writeFile(reportUrl, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.stdout.write(`Simulation report: ${decodeURIComponent(reportUrl.pathname)}\nNetwork requests: ${report.networkRequests}\n`);
  const failed = report.scenarios.filter((scenario) => scenario.status === "fail");
  const inconclusive = report.scenarios.filter((scenario) => scenario.status === "inconclusive");
  assert.equal(failed.length, 0, failed.map((scenario) => scenario.name).join(", "));
  if (process.env.NOVI_LIVE_MATCHING_REQUIRE_ALL === "1") assert.equal(inconclusive.length, 0, `Inconclusive: ${inconclusive.map((scenario) => scenario.name).join(", ")}`);
});

async function readSnapshot(url) {
  try { const value = JSON.parse(await readFile(url, "utf8")); return Date.now() - Date.parse(value.capturedAt) <= CACHE_TTL_MS ? value : null; }
  catch { return null; }
}
function sanitizeResult(result) { return { providerId: result.providerId, providerName: result.providerName, protocol: result.protocol, title: result.title, publishedAt: result.publishedAt, size: result.size, categories: result.categories, seeders: result.seeders, peers: result.peers, grabs: result.grabs, sourceAvailable: Boolean(result.sourceUrl) }; }
function restoreResult(result, index) { return { ...result, resultId: `snapshot-${index}`, ...(result.sourceAvailable ? { sourceUrl: "snapshot://available" } : {}) }; }
function publicResult(result) { return { provider: result.providerName, title: result.title, size: result.size, seeders: result.seeders }; }
function safeName(value) { return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
