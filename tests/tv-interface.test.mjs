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
  vm.runInNewContext(code, { exports, require: name => { if(name==="next/link")return {default:({children,prefetch,...props})=>{assert.equal(prefetch,false);return jsx.jsx("a",{...props,children});}}; if (name === "react") return React; if (name === "react/jsx-runtime") return jsx; if (name.endsWith(".module.css")) return css; assert.ok(name in dependencies, name); return dependencies[name]; }, Object, Number, URLSearchParams, Promise, console });
  return exports;
}
test("TV route helpers keep links, episode context and pagination within bounded TV pages", () => {
  assert.equal(tvView("search"), "search"); assert.equal(tvView("__proto__"), "home");
  assert.equal(isTvInterface("/tv/title/movie/1"), true); assert.equal(isTvInterface("/tv-tools"), false);
  assert.equal(tvTitleHref({ mediaType: "series", tvdbId: 42 }, { seasonNumber: 0, episodeNumber: 2 }), "/tv/title/series/42?season=0&episode=2");
  assert.equal(boundedPage("999999"), 420); assert.equal(boundedPage("-1"), 0); assert.equal(boundedPage("1e9"), 0);
});

test("TV entry preserves views and searches in the shared client after authentication", async () => {
  let user = null;
  const { hostedTvHref } = await import('../app/tv/hosted-document.ts');
  const home = await load('app/tv/page.tsx', {
    'next/navigation': { redirect: path => { throw new Error('REDIRECT ' + path); } },
    '@/modules/accounts/supabase-server': { getNoviUser: async () => user },
    './hosted-document': { hostedTvHref },
  });
  const render = params => home.default({ searchParams: Promise.resolve(params) });
  await assert.rejects(render({ view: 'search', q: 'Space & Stars' }), /REDIRECT \/login\?returnTo=/);
  user = { id: 'viewer-A' };
  await assert.rejects(render({ view: 'search', q: 'Space & Stars' }), /REDIRECT \/tv\/app\?view=search&q=Space\+%26\+Stars/);
  await assert.rejects(render({ view: 'playlists', token: 'never-forward' }), error => !error.message.includes('never-forward') && error.message.includes('view=playlists'));
});

test("TV playback controls share one launcher and omit desktop maintenance/download actions", async () => {
  const marker = name => () => jsx.jsx("button", { children: name });
  const history = { playbackKey: () => "movie:42", readPlaybackHistory: () => [], subscribePlaybackHistory: () => () => {}, syncPlaybackHistory: async () => [], resumable: () => false };
  const tvControls = await load('app/tv/title-controls.tsx',{'./controls':{TvButton:props=>jsx.jsx('button',{disabled:props.disabled||props.busy,children:props.children}),TvStatus:({children,error})=>jsx.jsx('p',{role:error?'alert':'status',children})},'./icons':{TvIcon:()=>null},'../watchlist-button':{WatchlistButton:marker('Watchlist')}});
  const tvPreparation = await load('app/tv/title-preparation.tsx',{'./title-preparation-lock.ts':await import('../app/tv/title-preparation-lock.ts')});
  const playbackUi = await load("app/title-actions.tsx", {
    "./saved-version-picker": { SavedVersionPicker: marker("Select version") },
    "./downloads/download-button": { DownloadButton: marker("Download") },
    "./airlock-controls": { AirlockControls: marker("Retention") },
    "./retention-controls": { RetentionControls: marker("Retention") },
    "./playlists/playlist-button": { PlaylistButton: marker("Playlist") },
    "./watchlist-button": { WatchlistButton: marker("Watchlist") },
    "./series-playback":await import("../app/series-playback.ts"),
    "./playback-history": history,
    "./acquisition-client": { contextFor: title => ({ tvdbId: title.tvdbId }) },
    "./library-status": { useLibraryEntries: () => [], entryFor: () => null },
    "@/modules/tvdb/release": { isUpcomingRelease: () => false, releaseLabel: () => null },
    "./watch/playback-launcher": { PlaybackLauncherProvider: ({ children }) => jsx.jsx("div", { "data-test-launcher": "", children }), usePlaybackLauncher: () => null },
    './tv/title-controls':tvControls,'./tv/title-preparation':tvPreparation,
    './title/season-selection':{useSeasonSelection:()=>null},
    './title/continue-removal':{useContinueRemoval:()=>({listed:false,removing:false,remove:async()=>""})},
  });
  const title = { tvdbId: 42, mediaType: "movie", name: "Fixture", year: "2026" };
  const tree = jsx.jsx(playbackUi.TitlePlaybackProvider, { children: [jsx.jsx(playbackUi.TitleActions, { title, variant: "tv" }, "title"), jsx.jsx(playbackUi.EpisodeActions, { title, target: { kind: "episode", seasonNumber: 1, episodeNumber: 1 }, variant: "tv" }, "episode")] });
  const html = renderToStaticMarkup(tree);
  assert.equal((html.match(/data-test-launcher/g) || []).length, 1);
  assert.match(html, /Loading playback/); assert.match(html, /Watchlist/);
  assert.doesNotMatch(html, /Download|Versions|Select version|Playlist|title-management/);
  const standard = renderToStaticMarkup(jsx.jsx(playbackUi.TitleActions, { title }));
  assert.match(standard, /Download/); assert.match(standard, /class="tv_icons"><button>Select version<\/button><button>Watchlist<\/button>/, "version selector is the first secondary icon outside primary playback"); assert.doesNotMatch(standard, /title-management/, "source management remains in Settings");
  const props={episodeKey:'1:1',label:'Play',loaded:true,blocked:false,restart:false,available:true,completed:false,marking:false,progress:null,message:'https://example.invalid/private-source',onPlay(){},onCancel(){},onWatched(){}};
  const preparing=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,watching:true,failure:null}));
  assert.match(preparing,/Cancel preparation/);assert.doesNotMatch(preparing,/example.invalid|private-source/);
  const failed=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,watching:false,failure:'play'}));
  const completed=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,completed:true,watching:false,failure:null}));assert.match(completed,/Mark unwatched/);assert.match(completed,/>Watched</);
  const waiting=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,loaded:false,watching:false,failure:null}));assert.match(waiting,/Loading status/);assert.match(waiting,/Loading viewing progress/);
  const toolbar=renderToStaticMarkup(jsx.jsx(tvControls.TvTitleActionBar,{...props,title,label:'Resume S1 E2',restart:true,watching:false,canMark:true,watchedLabel:'Mark watched',failure:null}));assert.match(toolbar,/Resume S1 E2.*Watchlist.*Mark watched.*Start over/);assert.doesNotMatch(toolbar,/title-library/);
  assert.match(failed,/Try playback again/);assert.match(failed,/role="alert"/);assert.doesNotMatch(failed,/private-source/);
});

test("TV title links enter the shared detail dialog and preserve episode context", async () => {
  let user = null;
  const { hostedTvHref } = await import('../app/tv/hosted-document.ts');
  const page = await load('app/tv/title/[mediaType]/[tvdbId]/page.tsx', {
    'next/navigation': { redirect: path => { throw new Error('REDIRECT ' + path); }, notFound() { throw new Error('NOT FOUND'); } },
    '@/modules/accounts/supabase-server': { getNoviUser: async () => user },
    '../../../hosted-document': { hostedTvHref },
  });
  const render = (mediaType = 'series') => page.default({ params: Promise.resolve({ mediaType, tvdbId: '42' }), searchParams: Promise.resolve({ season: '2', episode: '17' }) });
  await assert.rejects(render(), /REDIRECT \/login/);
  user = { id: 'viewer-B' };
  await assert.rejects(render('book'), /NOT FOUND/);
  await assert.rejects(render(), error => error.message.startsWith('REDIRECT /tv/app?') && error.message.includes('season=2') && error.message.includes('episode=17') && error.message.includes('tvdbId=42'));
});
