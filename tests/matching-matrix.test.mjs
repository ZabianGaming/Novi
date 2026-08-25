import assert from "node:assert/strict";
import test from "node:test";
import { selectBestRelease } from "../modules/acquisition/release-selection.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";
import { selectBestSubDlFile } from "../modules/subtitles/selection.ts";

const [compact, balanced, cinema] = BUILT_IN_SEARCH_PROFILES;
let candidateSequence = 0;
const MiB = 1024 ** 2;

function candidate(title, { sizeMiB = 1800, seeders = 20, categories = [], providerId = "fixture" } = {}) {
  candidateSequence += 1;
  return {
    providerId,
    providerName: "Offline fixture",
    protocol: "native",
    resultId: `fixture-${candidateSequence}`,
    title,
    publishedAt: null,
    size: sizeMiB * MiB,
    categories,
    seeders,
    peers: null,
    grabs: null,
    sourceUrl: `magnet:?xt=urn:btih:${candidateSequence.toString(16).padStart(40, "0")}`,
  };
}

const movieIdentities = [
  ["Dune: Part Two", "2024", "Dune.Part.Two.2024.1080p.WEB-DL.H264.AAC"],
  ["Spider-Man: Across the Spider-Verse", "2023", "Spider.Man.Across.the.Spider.Verse.2023.1080p.WEB-DL.H264.AAC"],
  ["A Quiet Place: Day One", "2024", "A.Quiet.Place.Day.One.2024.1080p.WEB-DL.H264.AAC"],
  ["Mission: Impossible - Dead Reckoning", "2023", "Mission.Impossible.Dead.Reckoning.2023.1080p.WEB-DL.H264.AAC"],
  ["Pokémon Detective Pikachu", "2019", "Pokemon.Detective.Pikachu.2019.1080p.BluRay.H264.AAC"],
  ["WALL-E", "2008", "WALL.E.2008.1080p.BluRay.H264.AAC"],
  ["The Batman", "2022", "Batman.2022.1080p.WEB-DL.H264.AAC"],
  ["28 Years Later", "2025", "28.Years.Later.2025.1080p.WEB-DL.H264.AAC"],
  ["Borat Subsequent Moviefilm", "2020", "Borat.Subsequent.Moviefilm.2020.1080p.WEB-DL.H264.AAC"],
  ["Godzilla x Kong: The New Empire", "2024", "Godzilla.x.Kong.The.New.Empire.2024.1080p.WEB-DL.H264.AAC"],
  ["Knives Out", "2019", "Knives.Out.2019.1080p.BluRay.H264.AAC"],
  ["Nope", "2022", "Nope.2022.1080p.WEB-DL.H264.AAC"],
  ["It", "2017", "It.2017.1080p.BluRay.H264.AAC"],
  ["Crash", "2004", "Crash.2004.1080p.BluRay.H264.AAC"],
  ["Gladiator II", "2024", "Gladiator.II.2024.1080p.WEB-DL.H264.AAC"],
];

for (const [title, year, release] of movieIdentities) {
  test(`matching matrix · movie identity · ${title} (${year})`, () => {
    const wrongYear = release.replace(year, String(Number(year) - 10));
    const request = { title, year, mediaType: "movie", query: `${title} ${year}` };
    const selected = selectBestRelease([
      candidate(wrongYear, { seeders: 500, sizeMiB: 700 }),
      candidate(release, { seeders: 5, sizeMiB: 3200 }),
    ], request, balanced);
    assert.equal(selected?.title, release);
  });
}

const episodeIdentities = [
  ["The Last of Us", 2, 3],
  ["How I Met Your Mother", 5, 12],
  ["3 Body Problem", 1, 6],
  ["Severance", 2, 9],
  ["Pokémon Horizons", 1, 18],
  ["Tomb Raider King", 1, 2],
  ["House of the Dragon", 2, 4],
  ["Only Murders in the Building", 4, 7],
];

for (const [title, season, episode] of episodeIdentities) {
  test(`matching matrix · exact episode · ${title} S${season}E${episode}`, () => {
    const scope = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
    const request = { title, year: null, mediaType: "series", query: `${title} ${scope}`, season, episode };
    const selected = selectBestRelease([
      candidate(`${title} S${String(season).padStart(2, "0")}E${String(episode + 1).padStart(2, "0")} 1080p WEB-DL`, { seeders: 200 }),
      candidate(`${title} S${String(season + 1).padStart(2, "0")}E${String(episode).padStart(2, "0")} 1080p WEB-DL`, { seeders: 200 }),
      candidate(`${title} ${scope} 1080p WEB-DL`, { seeders: 2 }),
    ], request, balanced);
    assert.equal(selected?.title, `${title} ${scope} 1080p WEB-DL`);
  });
}

const foreignAudioTags = [
  "Ukr Dub", "Ukrainian Audio", "Rus Dubbed", "Russian Audio", "Hindi Dub",
  "Tamil Audio", "Spanish Dubbed", "French Audio", "German Dub", "Korean Audio",
  "Japanese Dub", "Italian Audio", "Polish Dubbed", "Arabic Audio", "VOSTFR",
];

for (const language of foreignAudioTags) {
  test(`matching matrix · language policy · rejects ${language} for ordinary video`, () => {
    const request = { title: "Language Movie", year: "2025", mediaType: "movie", query: "Language Movie 2025" };
    const english = candidate("Language Movie 2025 720p WEB-DL H264 AAC", { seeders: 1, sizeMiB: 2400 });
    const foreign = candidate(`Language Movie 2025 2160p WEB-DL [${language}]`, { seeders: 1000, sizeMiB: 700 });
    assert.equal(selectBestRelease([foreign, english], request, compact)?.title, english.title);
  });
}

const unsafeExtensions = ["exe", "scr", "bat", "cmd", "com", "msi", "apk", "dmg", "pkg", "vbs", "ps1", "jar", "lnk"];
for (const extension of unsafeExtensions) {
  test(`matching matrix · payload safety · rejects .${extension}`, () => {
    const request = { title: "Safety Movie", year: "2025", mediaType: "movie", query: "Safety Movie 2025" };
    const safe = candidate("Safety Movie 2025 720p WEB-DL H264 AAC", { seeders: 1 });
    const unsafe = candidate(`Safety Movie 2025 2160p WEB-DL.${extension}`, { seeders: 5000 });
    assert.equal(selectBestRelease([unsafe, safe], request, cinema)?.title, safe.title);
  });
}

test("matching matrix · anime absolute numbering remains eligible", () => {
  const request = { title: "Fixture Anime", year: null, mediaType: "series", query: "Fixture Anime S02E03", season: 2, episode: 3, absoluteEpisode: 15, isAnime: true };
  const absolute = candidate("Fixture Anime - 15 1080p Japanese Audio", { seeders: 8 });
  assert.equal(selectBestRelease([absolute], request, balanced)?.title, absolute.title);
});

test("matching matrix · an episode search may select a matching season pack", () => {
  const request = { title: "Pack Show", year: null, mediaType: "series", query: "Pack Show S05E12", season: 5, episode: 12 };
  const pack = candidate("Pack Show S05 1080p WEB-DL Complete Season", { seeders: 12 });
  const wrongEpisode = candidate("Pack Show S05E13 1080p WEB-DL", { seeders: 200 });
  assert.equal(selectBestRelease([wrongEpisode, pack], request, balanced)?.title, pack.title);
});

test("matching matrix · anime English audio outranks Japanese across every built-in profile", () => {
  for (const profile of BUILT_IN_SEARCH_PROFILES) {
    const request = { title: "Fixture Anime", year: null, mediaType: "series", query: "Fixture Anime S01E04", season: 1, episode: 4, absoluteEpisode: 4, isAnime: true };
    const japanese = candidate("Fixture Anime - 04 2160p Japanese Audio", { seeders: 2000, sizeMiB: 300 });
    const dual = candidate("Fixture Anime S01E04 720p Dual Audio", { seeders: 1, sizeMiB: 3000 });
    assert.equal(selectBestRelease([japanese, dual], request, profile)?.title, dual.title, profile.id);
  }
});

test("matching matrix · profile extremes preserve their intended direction", () => {
  const request = { title: "Slider Movie", year: "2025", mediaType: "movie", query: "Slider Movie 2025" };
  const large = candidate("Slider Movie 2025 2160p WEB-DL H264 AAC", { seeders: 20, sizeMiB: 24000 });
  const small = candidate("Slider Movie 2025 720p WEB-DL H264 AAC", { seeders: 20, sizeMiB: 650 });
  assert.equal(selectBestRelease([large, small], request, { ...balanced, quality: 100, efficientSize: 0 })?.title, large.title);
  assert.equal(selectBestRelease([large, small], request, { ...balanced, quality: 0, efficientSize: 100 })?.title, small.title);
});

test("matching matrix · every profile accepts a sole viable release regardless of size", () => {
  const request = { title: "Fallback Movie", year: "2025", mediaType: "movie", query: "Fallback Movie 2025" };
  const sole = candidate("Fallback Movie 2025 2160p Remux H264 AAC", { seeders: 1, sizeMiB: 48000 });
  for (const profile of BUILT_IN_SEARCH_PROFILES) assert.equal(selectBestRelease([sole], request, profile)?.title, sole.title, profile.id);
});

const releaseGroups = ["DKS", "FLUX", "NTb", "RARBG", "YTS", "EVO", "AMZN", "NOGRP", "CMRG", "KiNGS", "HONE", "TEPES"];
for (const group of releaseGroups) {
  test(`matching matrix · subtitle cut affinity · ${group}`, () => {
    const input = { mediaType: "movie", title: "Cut Movie", year: "2025", imdbId: "tt12345678", season: null, episode: null, releaseName: `Cut.Movie.2025.1080p.WEB-DL.H264-${group}.mkv` };
    const payload = subtitlePayload([
      `Cut.Movie.2025.1080p.WEB-DL.H264-OTHER.en.srt`,
      `Cut.Movie.2025.1080p.WEB-DL.H264-${group}.en.srt`,
    ]);
    assert.equal(selectBestSubDlFile(payload, input, true)?.name, `Cut.Movie.2025.1080p.WEB-DL.H264-${group}.en.srt`);
  });
}

for (let episode = 1; episode <= 24; episode += 1) {
  test(`matching matrix · subtitle episode identity · S01E${String(episode).padStart(2, "0")}`, () => {
    const exact = `Episode.Show.S01E${String(episode).padStart(2, "0")}.en.srt`;
    const other = `Episode.Show.S01E${String(episode === 24 ? 23 : episode + 1).padStart(2, "0")}.en.srt`;
    const input = { mediaType: "series", title: "Episode Show", year: "2025", imdbId: "tt12345678", season: 1, episode, releaseName: exact.replace(/\.en\.srt$/, ".mkv") };
    assert.equal(selectBestSubDlFile(subtitlePayload([other, exact]), input, true)?.name, exact);
  });
}

test("matching matrix · release selection is stable across provider result ordering", () => {
  const request = { title: "Order Movie", year: "2025", mediaType: "movie", query: "Order Movie 2025" };
  const values = [
    candidate("Order Movie 2015 2160p BluRay", { seeders: 1000 }),
    candidate("Order Movie 2025 720p WEB-DL H264 AAC", { seeders: 2, sizeMiB: 900 }),
    candidate("Order Movie 2025 1080p WEB-DL H264 AAC", { seeders: 40, sizeMiB: 1800 }),
    candidate("Making of Order Movie 2025 1080p", { seeders: 500 }),
  ];
  const expected = selectBestRelease(values, request, balanced)?.title;
  assert.ok(expected);
  for (let seed = 1; seed <= 32; seed += 1) assert.equal(selectBestRelease(shuffle(values, seed), request, balanced)?.title, expected, `seed ${seed}`);
});

test("matching matrix · subtitle selection is stable across provider result ordering", () => {
  const expected = "Order.Movie.2025.1080p.WEB-DL.H264-FLUX.en.srt";
  const names = ["Order.Movie.2015.1080p.BluRay.en.srt", "Order.Movie.2025.1080p.WEB-DL.H264-OTHER.en.srt", expected];
  const input = { mediaType: "movie", title: "Order Movie", year: "2025", imdbId: "tt12345678", season: null, episode: null, releaseName: "Order.Movie.2025.1080p.WEB-DL.H264-FLUX.mkv" };
  for (let seed = 1; seed <= 32; seed += 1) assert.equal(selectBestSubDlFile(subtitlePayload(shuffle(names, seed)), input, true)?.name, expected, `seed ${seed}`);
});

function subtitlePayload(names) {
  return { status: true, subtitles: names.map((name, index) => ({
    release_name: name.replace(/\.srt$/, ""),
    lang: "English",
    unpack_files: [{ name, release_name: name.replace(/\.srt$/, ""), language: "English", format: "srt", url: `/subtitle/offline-${index}/file` }],
  })) };
}

function shuffle(values, seed) {
  const result = [...values]; let state = seed >>> 0;
  for (let index = result.length - 1; index > 0; index -= 1) { state = (state * 1664525 + 1013904223) >>> 0; const target = state % (index + 1); [result[index], result[target]] = [result[target], result[index]]; }
  return result;
}
