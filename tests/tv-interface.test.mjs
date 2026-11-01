import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { tvView, boundedPage, isTvInterface, tvTitleHref } from "../app/tv/interface-model.ts";

const css = { default: new Proxy({}, { get: (_, key) => `tv_${key}` }) };
async function load(path, dependencies) {
  const exports = {};
  const code = ts.transpileModule(await readFile(new URL(`../${path}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: name => { if (name === "react") return React; if (name === "react/jsx-runtime") return jsx; if (name.endsWith(".module.css")) return css; assert.ok(name in dependencies, name); return dependencies[name]; }, Object, Number, URLSearchParams, Promise, console });
  return exports;
}
test("TV route helpers keep links, episode context and pagination within bounded TV pages", () => {
  assert.equal(tvView("search"), "search"); assert.equal(tvView("__proto__"), "home");
  assert.equal(isTvInterface("/tv/title/movie/1"), true); assert.equal(isTvInterface("/tv-tools"), false);
  assert.equal(tvTitleHref({ mediaType: "series", tvdbId: 42 }, { seasonNumber: 0, episodeNumber: 2 }), "/tv/title/series/42?season=0&episode=2");
  assert.equal(boundedPage("999999"), 420); assert.equal(boundedPage("-1"), 0); assert.equal(boundedPage("1e9"), 0);
});

test("TV design preview requires authentication before rendering fixture controls", async () => {
  let user = null, rendered = 0;
  const page = await load("app/tv/design/page.tsx", {
    "next/navigation": { redirect: path => { throw new Error(`REDIRECT ${path}`); } },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "../interface-shell": { TvShell: ({ children }) => children },
    "./preview": { TvDesignPreview: () => { rendered++; return jsx.jsx("div", { children: "Fixture controls" }); } },
  });
  await assert.rejects(page.default(), /REDIRECT \/login\?returnTo=%2Ftv%2Fdesign/);
  assert.equal(rendered, 0);
  user = { id: "viewer-A" };
  assert.match(renderToStaticMarkup(await page.default()), /Fixture controls/);
  assert.equal(rendered, 1);
});

test("TV server pages authorize first, load only the viewer's data, and isolate search/settings", async () => {
  const shell = await load("app/tv/interface-shell.tsx", { "./interface-model": { tvTitleHref }, "./icons": { TvIcon: () => null } });
  let user = null; const calls = [];
  const item = { mediaType: "movie", tvdbId: 42, name: "Fixture movie", imageUrl: null, year: "2026", slug: null, releaseDate: null, overview: null, score: 0 };
  const home = await load("app/tv/page.tsx", {
    "next/navigation": { redirect: path => { throw new Error(`REDIRECT ${path}`); } },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/watchlist/store": { listWatchlist: async id => { calls.push(["watchlist", id]); return [item]; } },
    "@/modules/playback/progress-store": { listPlaybackProgress: async id => { calls.push(["progress", id]); return []; } },
    "@/modules/playback/continue-store": { readContinueDismissals: async id => { calls.push(["dismissals", id]); return {}; } },
    "@/modules/tvdb/client": { TvdbClient: class { async findTitlesPage(query) { calls.push(["search", query]); return { data: [item], nextOffset: 36 }; } } },
    "@/modules/tvdb/config": { getTvdbConfiguration: () => ({ configured: false }) },
    "@/modules/discovery/trending": {}, "@/modules/discovery/household": {},
    "@/modules/runtime": { getRuntimeBindings: () => ({}) }, "@/modules/persistence": {},
    "../home-personal-rows": { watchlistCatalogItem: value => [value], resolveContinueWatching: async () => [] },
    "./interface-shell": shell, "./interface-settings": { TvSettingsActions: () => jsx.jsx("button", { children: "Sign out" }) },
    "./interface-model": { tvView, boundedPage, tvTitleHref },
  });
  const page = params => home.default({ searchParams: Promise.resolve(params) });
  await assert.rejects(page({}), /REDIRECT \/login/); assert.deepEqual(calls, []);
  user = { id: "viewer-A", displayName: "Viewer", role: "member" };
  let html = renderToStaticMarkup(await page({}));
  assert.deepEqual(calls, [["watchlist", "viewer-A"], ["progress", "viewer-A"], ["dismissals", "viewer-A"]]);
  assert.match(html, /\/tv\/title\/movie\/42/); assert.match(html, /TV navigation/); assert.doesNotMatch(html, /DesktopFeatured|CatalogHeader/);
  calls.length = 0; html = renderToStaticMarkup(await page({ view: "search", q: "fixture" }));
  assert.deepEqual(calls, [["search", "fixture"]]); assert.match(html, /Next results/);
  calls.length = 0; await page({ view: "settings" }); assert.deepEqual(calls, []);
  calls.length = 0; await page({ view: "watchlist" }); assert.deepEqual(calls, [["watchlist", "viewer-A"]]);
});

test("TV playback controls share one launcher and omit desktop maintenance/download actions", async () => {
  const marker = name => () => jsx.jsx("button", { children: name });
  const history = { playbackKey: () => "movie:42", readPlaybackHistory: () => [], subscribePlaybackHistory: () => () => {}, syncPlaybackHistory: async () => [], resumable: () => false };
  const playbackUi = await load("app/title-actions.tsx", {
    "./downloads/download-button": { DownloadButton: marker("Download") },
    "./playback-version-maintenance": { PlaybackVersionMaintenance: marker("Versions") },
    "./airlock-controls": { AirlockControls: marker("Retention") },
    "./retention-controls": { RetentionControls: marker("Retention") },
    "./playlists/playlist-button": { PlaylistButton: marker("Playlist") },
    "./watchlist-button": { WatchlistButton: marker("Watchlist") },
    "./playback-history": history,
    "./acquisition-client": { contextFor: title => ({ tvdbId: title.tvdbId }) },
    "./library-status": { useLibraryEntries: () => [], entryFor: () => null },
    "@/modules/tvdb/release": { isUpcomingRelease: () => false },
    "./watch/playback-launcher": { PlaybackLauncherProvider: ({ children }) => jsx.jsx("div", { "data-test-launcher": "", children }), usePlaybackLauncher: () => null },
  });
  const title = { tvdbId: 42, mediaType: "movie", name: "Fixture", year: "2026" };
  const tree = jsx.jsx(playbackUi.TitlePlaybackProvider, { children: [jsx.jsx(playbackUi.TitleActions, { title, variant: "tv" }, "title"), jsx.jsx(playbackUi.EpisodeActions, { title, target: { kind: "episode", seasonNumber: 1, episodeNumber: 1 }, variant: "tv" }, "episode")] });
  const html = renderToStaticMarkup(tree);
  assert.equal((html.match(/data-test-launcher/g) || []).length, 1);
  assert.match(html, /Start watching/); assert.match(html, /Watchlist/);
  assert.doesNotMatch(html, /Download|Versions|Playlist|title-management/);
  const standard = renderToStaticMarkup(jsx.jsx(playbackUi.TitleActions, { title }));
  assert.match(standard, /Download/); assert.match(standard, /Versions/);
});

test("TV title pages validate identity, scope progress, and bound episode rendering", async () => {
  const { preferredSeason } = await import("../app/title/episode-season.ts");
  let user = null; const calls = [];
  const title = { mediaType: "series", tvdbId: 42, name: "Fixture series", year: "2026", imageUrl: null, genres: [], runtime: 45, seasons: [{ seasonNumber: 1, episodes: Array.from({ length: 40 }, (_, index) => ({ tvdbId: index + 100, seasonNumber: 1, episodeNumber: index + 1, name: `Episode ${index + 1}`, aired: "2026-01-01" })) }] };
  const wrapper = ({ children }) => jsx.jsx("div", { children });
  const page = await load("app/tv/title/[mediaType]/[tvdbId]/page.tsx", {
    "next/navigation": { notFound: () => { throw new Error("NOT FOUND"); }, redirect: () => { throw new Error("REDIRECT"); } },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/playback/progress-store": { listPlaybackProgress: async id => { calls.push(["progress", id]); return []; } },
    "@/modules/tvdb/client": { TvdbClient: class { async getTitle(type, id) { calls.push(["title", type, id]); return title; } }, TvdbError: class extends Error {} },
    "../../../../title-actions": { TitleActions: ({ variant }) => jsx.jsx("button", { children: `Primary ${variant}` }), EpisodeActions: ({ target }) => jsx.jsx("button", { "data-test-episode": target.episodeNumber, children: "Play" }), TitlePlaybackProvider: wrapper },
    "../../../../library-status": { LibraryStatusProvider: wrapper },
    "../../../../title/episode-season": { preferredSeason },
    "../../../interface-shell": { TvShell: wrapper },
    "../../../interface-model": { boundedPage, tvTitleHref },
  });
  const render = (params = { mediaType: "series", tvdbId: "42" }, search = {}) => page.default({ params: Promise.resolve(params), searchParams: Promise.resolve(search) });
  await assert.rejects(render(), /REDIRECT/); assert.deepEqual(calls, []);
  user = { id: "viewer-B" }; await assert.rejects(render({ mediaType: "book", tvdbId: "42" }), /NOT FOUND/); assert.deepEqual(calls, []);
  let html = renderToStaticMarkup(await render());
  assert.deepEqual(calls, [["title", "series", 42], ["progress", "viewer-B"]]);
  assert.equal((html.match(/data-test-episode/g) || []).length, 18); assert.match(html, /Primary tv/); assert.match(html, /Next episodes/);
  html = renderToStaticMarkup(await render(undefined, { season: "1", episode: "40" }));
  assert.equal((html.match(/data-test-episode/g) || []).length, 4); assert.match(html, /Continue with Episode 40/);
  html = renderToStaticMarkup(await render(undefined, { page: "999999" }));
  assert.equal((html.match(/data-test-episode/g) || []).length, 4);
});
