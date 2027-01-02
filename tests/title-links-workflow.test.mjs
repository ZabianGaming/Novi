import assert from "node:assert/strict";
import { test } from "node:test";
import { audioText, checkTitles, emptyFilter, episodeState, improveTitle, pickReleases, releaseScope, reviewCount, seasonGroups, seasonsName, summarise, summaryText } from "../app/settings/title-links-workflow.ts";

const today = "2027-01-02";
const episode = (season, number, link = null, problem = null, aired = "2026-01-01") => ({ key: season * 10000 + number, episode: number, name: `Part ${number}`, aired, runtimeMinutes: 45, link, problem });
const link = (release, extra = {}) => ({ source: "automatic", id: null, hash: release[0].repeat(40), release, size: 1e9, fileSize: null, episodes: 1, edition: null, kept: [], audio: null, ...extra });
const show = (seasons, links) => ({ mediaType: "series", tvdbId: 1, name: "The Show", year: "2020", imageUrl: null, runtimeMinutes: 45, checkedAt: null, movie: null, others: [], blocked: [], links, seasons: seasons.map((episodes, index) => ({ season: index + 1, episodes })) });
const view = () => show([
  [episode(1, 1, "pack"), episode(1, 2, "pack")], [episode(2, 1, "pack"), episode(2, 2, "pack")],
  [episode(3, 1, "one", "fallback"), episode(3, 2, null, "none"), episode(3, 3, null, null, "2027-01-01"), episode(3, 4, null, null, "2027-01-09"), episode(3, 5, null, null, null)],
], { pack: link("a Show S01-S02 1080p", { episodes: 4 }), one: link("b Show S03E01 720p") });

test("neighbouring seasons of one pack are one row, and a partly linked season stands alone", () => {
  assert.deepEqual(seasonGroups(view(), today), [{ seasons: [1, 2], link: "pack" }, { seasons: [3], link: null }]);
  assert.deepEqual([seasonsName([1, 2, 3]), seasonsName([1, 3]), seasonsName([4])], ["Seasons 1–3", "Seasons 1, 3", "Season 4"]);
  const summary = summarise(view(), [3], today);
  assert.deepEqual([summary.aired, summary.linked, summary.missing, summary.flagged, summaryText(summary)], [3, 1, 1, 1, "1 missing, 1 needs review"]);
  assert.equal(summaryText(summarise(view(), [1, 2], today)), "OK");
});

test("unaired and new episodes are not problems, and a kept problem stops counting", () => {
  const title = view(), states = title.seasons[2].episodes.map(item => episodeState(title, item, today));
  assert.deepEqual(states.map(state => state.flagged), ["fallback", "none", null, null, null]);
  assert.deepEqual(states.slice(2).map(state => state.text), ["Aired Jan 1, 2027, still looking", "Airs Jan 9, 2027", "No air date yet"]);
  assert.equal(reviewCount(title, today), 2);
  title.links.one.kept = ["fallback"];
  assert.equal(reviewCount(title, today), 1);
  assert.equal(episodeState(title, title.seasons[2].episodes[0], today).text, "Kept by you");
});

test("audio is described by what Novi will do with it", () => {
  assert.equal(audioText({ languages: ["fre", "eng"], english: true }), "French (first), English. Novi plays English.");
  assert.equal(audioText({ languages: ["fre", "spa"], english: false }), "French (first), Spanish. Novi skips this copy.");
  assert.equal(audioText({ languages: ["eng"], english: true }), "English.");
  assert.equal(audioText({ languages: ["und"], english: null }), "Unlabelled.");
});

const option = (release, extra = {}) => ({ hash: release[0].repeat(40), magnet: "", release, size: 1e10, cached: true, seeders: 5, kind: "season", seasons: [3], resolution: "1080p", edition: "unknown", episodes: 8, wanted: 8, perHour: 1, fit: "good", blocked: false, current: false, ...extra });
test("the picker puts the fullest good pack first and hides releases over the limit until asked", () => {
  const releases = [option("a part", { episodes: 3, wanted: 3 }), option("b full"), option("c huge", { fit: "over", size: 9e10 }), option("d gone", { cached: false }), option("e low", { fit: "low", resolution: "720p" }), option("f blocked", { blocked: true }), option("g wide", { kind: "seasons", seasons: [1, 2, 3], episodes: 24 })];
  const pick = (filter = {}) => { const { shown, over } = pickReleases(releases, { ...emptyFilter, ...filter }, { mediaType: "series", tvdbId: 1, seasons: [3] }); return [shown.map(item => item.release[0]).join(""), over]; };
  assert.deepEqual(pick(), ["bgaef", 1]);
  assert.equal(pick({ over: true, sort: "large" })[0][0], "c");
  assert.deepEqual([pick({ kind: "seasons" })[0], pick({ resolution: "720p" })[0], pick({ cached: false })[0].includes("d")], ["g", "e", true]);
  assert.deepEqual([releaseScope(releases[6]), releaseScope(releases[0]), releaseScope(option("x", { kind: "unknown", seasons: [] }))], ["Seasons 1–3 pack, 24 episodes", "Season 3 pack, 3 episodes", "Contents not stated"]);
});

/** A server whose finds succeed for the listed targets and fix what they cover. */
function server(title, results) {
  const calls = [];
  return { calls, post: async body => {
    if (body.action === "check") return structuredClone(title);
    const name = body.episode ? `S${body.seasons[0]}E${body.episode}` : body.wide ? "wide" : body.seasons ? `S${body.seasons[0]}` : "movie";
    calls.push(name);
    const result = results[name] ?? { status: "kept" };
    if (result.status === "saved") {
      title.links[name] = link(result.release, { episodes: result.keys.length });
      for (const season of title.seasons) for (const item of season.episodes) if (result.keys.includes(item.key)) Object.assign(item, { link: name, problem: null });
    }
    return result;
  } };
}
const saved = (release, keys) => ({ status: "saved", changeId: `id-${release}`, release, keys });

test("fixing a show looks for wide packs, then season packs, then only the episodes still wrong", async () => {
  const title = show([[episode(1, 1, "low", "fallback"), episode(1, 2, null, "none")], [episode(2, 1, "low", "fallback"), episode(2, 2, "low", "fallback"), episode(2, 3, null, "none")], [episode(3, 1, "low")]], { low: link("z 720p", { episodes: 4 }) });
  const { calls, post } = server(title, { S1: saved("one", [10001, 10002]), S2: saved("two", [20001, 20002]), S2E3: saved("single", [20003]) });
  const seen = [], result = await improveTitle(structuredClone(title), post, { today, signal: new AbortController().signal, onChange: change => seen.push(change.where) });
  assert.deepEqual(calls, ["wide", "S1", "S2", "S2E3"]);
  assert.deepEqual(result.changes.map(change => [change.where, change.from, change.to]), [["Season 1", "z 720p, 1 missing", "one"], ["Season 2", "z 720p", "two"], ["Season 2, episode 3", "No link", "single"]]);
  assert.deepEqual([seen.length, result.busy, reviewCount(result.view, today)], [3, false, 0]);
});

test("a job gives up after three busy searches in a row, and stops when asked", async () => {
  const title = show([[1, 2, 3, 4, 5].map(number => episode(1, number, null, "none"))], {});
  const busy = { calls: 0, post: async () => { busy.calls++; return { status: "busy" }; } };
  const result = await improveTitle(title, busy.post, { today, signal: new AbortController().signal });
  assert.deepEqual([busy.calls, result.busy, result.changes], [3, true, []]);
  const controller = new AbortController(), stopped = { calls: 0 };
  await improveTitle(title, async () => { stopped.calls++; controller.abort(); return { status: "none" }; }, { today, signal: controller.signal });
  assert.equal(stopped.calls, 1);
});

test("checking every title goes on past one that fails", async () => {
  const titles = Array.from({ length: 7 }, (_, index) => ({ mediaType: "movie", tvdbId: index + 1 })), progress = [];
  const result = await checkTitles(titles, async body => { if (body.tvdbId === 3) throw new Error("gone"); }, new AbortController().signal, done => progress.push(done));
  assert.deepEqual([result, progress.at(-1)], [{ done: 7, failed: 1 }, 7]);
});
