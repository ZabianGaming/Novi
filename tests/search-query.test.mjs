import assert from "node:assert/strict";
import { test } from "node:test";
import { acronymVariant, fallbackVariants, hyphenVariants, normalizeQuery, phraseVariants, queryVariants, splitVariants, squash } from "../modules/discovery/search-query.ts";

test("normalizing folds case, accents, and stray whitespace", () => {
  assert.equal(normalizeQuery("  Spider-Man  "), "spider man");
  assert.equal(normalizeQuery("Léon"), "leon");
  assert.equal(normalizeQuery("Pokémon   Journeys"), "pokemon journeys");
  assert.equal(normalizeQuery("BLACK MIRROR"), "black mirror");
});

test("normalizing spells out ampersands the way catalogs title them", () => {
  assert.equal(normalizeQuery("Tom & Jerry"), "tom and jerry");
  assert.equal(normalizeQuery("Will&Grace"), "will and grace");
});

test("normalizing turns punctuation into word boundaries", () => {
  assert.equal(normalizeQuery("S.W.A.T."), "s w a t");
  assert.equal(normalizeQuery("Marvel's Daredevil"), "marvel s daredevil");
  assert.equal(normalizeQuery("Star Wars: Visions"), "star wars visions");
});

test("squashing removes every separator so styling differences stop mattering", () => {
  assert.equal(squash("Spider-Man"), "spiderman");
  assert.equal(squash("S.W.A.T."), "swat");
  assert.equal(squash("Tom & Jerry"), "tomandjerry");
});

test("a plain multi-word query is sent once, not padded with useless variants", () => {
  assert.deepEqual(queryVariants("Breaking Bad"), ["Breaking Bad", "breaking bad"]);
  assert.deepEqual(queryVariants("breaking bad"), ["breaking bad"]);
});

test("a hyphenated or dotted query also tries its squashed spelling", () => {
  assert.deepEqual(queryVariants("Spider-Man"), ["Spider-Man", "spider man", "spiderman"]);
  assert.deepEqual(queryVariants("S.W.A.T."), ["S.W.A.T.", "s w a t", "swat"]);
});

test("query variants stay short and never repeat themselves", () => {
  const variants = queryVariants("  The   Office  ");
  assert.deepEqual(variants, ["The   Office", "the office"]);
  assert.ok(queryVariants("A-B-C-D-E-F").length <= 3);
});

test("an empty or whitespace query produces no variants at all", () => {
  assert.deepEqual(queryVariants("   "), []);
  assert.deepEqual(queryVariants(""), []);
});

test("a run-together word is split with the longest leading word first", () => {
  assert.deepEqual(splitVariants("spiderman"), ["spider man", "spide rman", "spid erman", "spi derman"]);
});

test("a run-together compound is also tried with provider-friendly hyphenation", () => {
  assert.deepEqual(hyphenVariants("spiderman"), ["spider-man", "spide-rman", "spid-erman", "spi-derman"]);
  assert.deepEqual(hyphenVariants("spiderman brand new day"), []);
});

test("a rejected complete title falls back to distinctive leading and trailing phrases", () => {
  assert.deepEqual(phraseVariants("spiderman brand new day"), ["brand new day", "spiderman brand new", "new day", "spiderman brand"]);
  assert.deepEqual(phraseVariants("breaking bad"), ["bad", "breaking"]);
});

test("splitting is capped so one query never fans out unbounded", () => {
  const variants = splitVariants("theunbreakablekimmyschmidt");
  assert.equal(variants.length, 8);
  assert.equal(variants[0], "theunbreakablekimmyschm idt");
  assert.equal(variants[7], "theunbreakableki mmyschmidt");
});

test("queries that are already split or too short are never split further", () => {
  assert.deepEqual(splitVariants("spider man"), []);
  assert.deepEqual(splitVariants("dune"), []);
  assert.deepEqual(splitVariants(""), []);
});

test("a short run-together query is also tried as the acronym it probably is", () => {
  assert.equal(acronymVariant("swat"), "s.w.a.t.");
  assert.equal(acronymVariant("CSI"), "c.s.i.");
});

test("only short all-letter queries are treated as acronyms", () => {
  assert.equal(acronymVariant("spiderman"), null);
  assert.equal(acronymVariant("the office"), null);
  assert.equal(acronymVariant("24"), null);
  assert.equal(acronymVariant("a"), null);
  assert.equal(acronymVariant(""), null);
});

test("a query already written as an acronym is not rewritten into itself", () => {
  assert.equal(acronymVariant("s.w.a.t."), null);
});

test("fallback variants offer the acronym first and then the word splits", () => {
  assert.deepEqual(fallbackVariants("swat"), ["s.w.a.t."]);
  assert.deepEqual(fallbackVariants("spiderman"), [...hyphenVariants("spiderman"), ...splitVariants("spiderman")]);
  assert.equal(fallbackVariants("spiderman brand new day")[0], "brand new day");
  assert.deepEqual(fallbackVariants("breaking bad"), ["bad", "breaking", "break-ing"]);
  assert.deepEqual(fallbackVariants("xmen apocalypse").slice(0, 4), ["apocalypse", "apocaly-pse", "xmen", "x-men"]);
});
