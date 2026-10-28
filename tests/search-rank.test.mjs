import assert from "node:assert/strict";
import { test } from "node:test";
import { hasExactMatch, rankResults, relevance, similarity } from "../modules/discovery/search-rank.ts";

const item = (name, extra = {}) => ({ tvdbId: extra.tvdbId ?? name.length, mediaType: extra.mediaType ?? "movie", name, slug: null, imageUrl: null, year: extra.year ?? null, overview: null, score: extra.score ?? 0 });
const names = (items) => items.map((entry) => entry.name);

test("released exact titles remain first while official collections outrank marginal matches", () => {
  const results = rankResults("pokemon", [
    { ...item("Pokémon", { tvdbId: 1, score: 1000 }), searchSignals: { status: "Continuing" } },
    { ...item("Pokémon: Wild Card", { tvdbId: 2 }), searchSignals: { status: "Announced" } },
    { ...item("Pokémon the Movie: Secrets of the Jungle", { tvdbId: 3, year: "2020" }), searchSignals: { officialCollection: true, status: "Released" } },
    item("Pokémon Playthrough", { tvdbId: 4 }),
    item("Pokémon Future", { tvdbId: 5, year: "2099", score: 100000 }),
  ]);
  assert.deepEqual(results.map(entry => entry.tvdbId), [1, 3, 4]);
});

test("mainstream weighting does not hide unknown metadata or international and indie exact matches", () => {
  const results = rankResults("Italian Spiderman", [
    item("Italian Spiderman", { tvdbId: 1, score: 0 }),
    { ...item("Italian Spiderman Documentary", { tvdbId: 2, score: 100000 }), searchSignals: { officialCollection: true } },
  ]);
  assert.equal(results[0].tvdbId, 1);
});

test("similarity is 1 for identical strings and 0 for nothing in common", () => {
  assert.equal(similarity("dune", "dune"), 1);
  assert.equal(similarity("", ""), 1);
  assert.equal(similarity("abc", ""), 0);
});

test("similarity survives a single typo", () => {
  assert.ok(similarity("brekingbad", "breakingbad") > 0.85);
  assert.ok(similarity("intersteller", "interstellar") > 0.85);
});

test("similarity collapses for unrelated words", () => {
  assert.ok(similarity("dune", "friends") < 0.3);
});

test("a title that only differs by punctuation is treated as an exact hit", () => {
  assert.equal(relevance("spiderman", item("Spider-Man")), 1);
  assert.equal(relevance("swat", item("S.W.A.T.")), 1);
  assert.equal(relevance("tom and jerry", item("Tom & Jerry")), 1);
});

test("an exact title outranks one that merely contains the query", () => {
  const exact = relevance("spiderman", item("Spider-Man"));
  const prefixed = relevance("spiderman", item("Spider-Man: Homecoming"));
  const buried = relevance("spiderman", item("Italian Spiderman"));
  assert.ok(exact > prefixed, `${exact} > ${prefixed}`);
  assert.ok(prefixed > buried, `${prefixed} > ${buried}`);
});

test("ranking puts the real Spider-Man above the noise the provider returns", () => {
  const results = rankResults("spiderman", [
    item("Italian Spiderman"),
    item("Podel's GTA IV: SPIDERMAN"),
    item("Spider-Man: Homecoming", { year: "2017", score: 40 }),
    item("Spider-Man", { year: "2002", score: 90 }),
    item("Superman, Spiderman or Batman"),
  ]);
  assert.deepEqual(names(results).slice(0, 2), ["Spider-Man", "Spider-Man: Homecoming"]);
});

test("a broad franchise term keeps the exact original ahead of newer spinoffs", () => {
  const year = new Date().getUTCFullYear();
  const results = rankResults("spiderman", [
    item("Spider-Man", { tvdbId: 1, year: String(year - 24) }),
    item("Spider-Man: Lotus", { tvdbId: 2, year: String(year - 3) }),
    item("Spider-Man 2000: Legacy", { tvdbId: 3, year: String(year - 1) }),
    item("Spider-Man: Brand New Day", { tvdbId: 4, year: String(year) }),
    item("Spider-Man: Beyond the Spider-Verse", { tvdbId: 5, year: String(year + 1) }),
  ]);
  assert.equal(results[0].name, "Spider-Man");
});

test("specific multi-term matches remain relevance-first rather than blindly newest", () => {
  const year = new Date().getUTCFullYear();
  const results = rankResults("brand new day", [
    item("A Brand New Day in Space", { tvdbId: 1, year: String(year) }),
    item("Brand New Day", { tvdbId: 2, year: "1987" }),
    item("The Brand New Day Tour", { tvdbId: 3, year: String(year - 1) }),
  ]);
  assert.equal(results[0].name, "Brand New Day");
});

test("complete term coverage survives word order and joined compound differences", () => {
  assert.ok(relevance("brand new day spiderman", item("Spider-Man: Brand New Day")) > .9);
});

test("ranking recovers the intended title from a typo", () => {
  const results = rankResults("breking bad", [item("Breaking Band"), item("Breaking Bad Wolf"), item("Breaking Bad", { score: 900 }), item("Breaking The Band")]);
  assert.equal(results[0].name, "Breaking Bad");
});

test("a year typed in the query pulls that edition to the top", () => {
  const results = rankResults("avatar the last airbender 2024", [
    item("Avatar: The Last Airbender", { tvdbId: 1, year: "2005", score: 900 }),
    item("Avatar: The Last Airbender", { tvdbId: 2, year: "2024", score: 10 }),
  ]);
  assert.equal(results[0].tvdbId, 2);
});

test("provider prominence breaks ties between exact editions", () => {
  const results = rankResults("the office", [item("The Office", { tvdbId: 1, year: "2001", score: 10 }), item("The Office", { tvdbId: 2, year: "2005", score: 5000 })]);
  assert.equal(results[0].tvdbId, 2);
});

test("Pokemon surfaces the original and established movies before recent playthroughs", () => {
  const results = rankResults("Pokemon", [
    item("Pokémon Y Chesslocke", { tvdbId: 1, year: "2024", score: 0 }),
    item("Pokémon Violet", { tvdbId: 2, year: "2022", score: 0 }),
    item("Pokémon", { tvdbId: 3, mediaType: "series", year: "1997", score: 10000 }),
    item("Pokémon: The First Movie", { tvdbId: 4, year: "1998", score: 3000 }),
    item("Pokémon the Movie 2000: The Power of One", { tvdbId: 5, year: "1999", score: 2000 }),
    item("Pokémon Playthrough Challenges [MandJTV]", { tvdbId: 6, year: "2021", score: 0 }),
  ]);
  assert.deepEqual(results.slice(0, 3).map((entry) => entry.tvdbId), [3, 4, 5]);
  assert.equal(results.length, 6, "niche titles remain discoverable");
});

test("exact niche intent beats a popular partial match without special-casing franchises", () => {
  for (const title of ["Pokémon Violet", "Batman: Dying Is Easy", "Spider-Man: Lotus"]) {
    const results = rankResults(title, [
      item(`${title}: Behind the Scenes`, { tvdbId: 1, score: 1e20 }),
      item(title, { tvdbId: 2, score: 0 }),
    ]);
    assert.equal(results[0].tvdbId, 2);
  }
});

test("title numbers survive edition detection and explicit years select the intended edition", () => {
  assert.equal(rankResults("Pokemon 2000", [
    item("Pokémon 2000", { tvdbId: 1, year: "1999" }),
    item("Pokémon", { tvdbId: 2, year: "2000", score: 10000 }),
  ])[0].tvdbId, 1);
  assert.equal(rankResults("Batman 1989", [
    item("Batman", { tvdbId: 1, year: "1989", score: 10 }),
    item("Batman", { tvdbId: 2, year: "2022", score: 10000 }),
  ])[0].tvdbId, 1);
});

test("missing, negative and invalid prominence cannot poison ranking or hide exact titles", () => {
  for (const score of [0, -10, NaN, Infinity, undefined]) {
    const results = rankResults("Dune", [
      { ...item("Dune", { tvdbId: 1 }), score },
      item("Dune: Extras", { tvdbId: 2, score: 100000 }),
      item("Antiques Roadshow", { tvdbId: 3, score: 1e20 }),
    ]);
    assert.deepEqual(results.map((entry) => entry.tvdbId), [1, 2]);
  }
});

test("release year and provider input order do not decide otherwise tied results", () => {
  const entries = [item("Star Wars: Beta", { tvdbId: 2, year: "2026" }), item("Star Wars: Alfa", { tvdbId: 1, year: "1977" })];
  assert.deepEqual(names(rankResults("star wars", entries)), names(rankResults("star wars", [...entries].reverse())));
  assert.equal(rankResults("star wars", entries)[0].tvdbId, 1);
});

test("results unrelated to the query are dropped rather than padded in", () => {
  const results = rankResults("dune", [item("Dune", { score: 100 }), item("Grey's Anatomy"), item("Antiques Roadshow")]);
  assert.deepEqual(names(results), ["Dune"]);
});

test("the same title arriving from two query variants is only listed once", () => {
  const results = rankResults("dune", [item("Dune", { tvdbId: 7, mediaType: "movie" }), item("Dune", { tvdbId: 7, mediaType: "movie" }), item("Dune", { tvdbId: 7, mediaType: "series" })]);
  assert.equal(results.length, 2);
});

test("ranking honours the requested result limit", () => {
  const results = rankResults("star wars", Array.from({ length: 40 }, (unused, index) => item(`Star Wars ${index}`, { tvdbId: index })), { limit: 12 });
  assert.equal(results.length, 12);
});

test("an empty candidate list ranks to nothing instead of throwing", () => {
  assert.deepEqual(rankResults("dune", []), []);
});

test("an exact match is recognised through punctuation so search knows it can stop", () => {
  assert.equal(hasExactMatch("spiderman", [item("Italian Spiderman"), item("Spider-Man")]), true);
  assert.equal(hasExactMatch("swat", [item("Swati"), item("SWAT: Unit 887")]), false);
  assert.equal(hasExactMatch("dune", []), false);
});
