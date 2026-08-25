import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { selectBestRelease } from "../modules/acquisition/release-selection.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";
import { selectBestSubDlFile } from "../modules/subtitles/selection.ts";

const contracts = JSON.parse(await readFile(new URL("./fixtures/matching-contracts.json", import.meta.url), "utf8"));
const profiles = new Map(BUILT_IN_SEARCH_PROFILES.map((profile) => [profile.id, profile]));

for (const scenario of contracts.releaseCases) {
  test(`matching contract · release · ${scenario.name}`, () => {
    const candidates = scenario.candidates.map((candidate, index) => ({
      providerId: "fixture",
      providerName: "Recorded fixture",
      protocol: "native",
      resultId: `fixture-${index}`,
      title: candidate.title,
      publishedAt: null,
      size: candidate.sizeMiB * 1024 ** 2,
      categories: candidate.categories ?? [],
      seeders: candidate.seeders,
      peers: null,
      grabs: null,
      sourceUrl: `magnet:?xt=urn:btih:${String(index + 1).padStart(40, "0")}`,
    }));
    const selected = selectBestRelease(candidates, scenario.request, profiles.get(scenario.profile));
    assert.equal(selected?.title ?? null, scenario.expected);
  });
}

for (const scenario of contracts.subtitleCases) {
  test(`matching contract · subtitle · ${scenario.name}`, () => {
    const payload = { status: true, subtitles: scenario.results.map((result, index) => ({
      release_name: result.release_name,
      lang: result.lang,
      season: result.season,
      episode: result.episode,
      unpack_files: [{
        name: result.file,
        release_name: result.release_name,
        season: result.season,
        episode: result.episode,
        language: result.lang,
        format: "srt",
        url: `/subtitle/fixture-${index}/file`,
      }],
    })) };
    const selected = selectBestSubDlFile(payload, scenario.input, true);
    assert.equal(selected?.name ?? null, scenario.expected);
  });
}
