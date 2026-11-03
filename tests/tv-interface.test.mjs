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

test('real TV browsing renders episode-aware continuation without preparing or acquiring streams', async()=>{
  const shell=await load('app/tv/interface-shell.tsx',{'./interface-model':{tvTitleHref},'./icons':{TvIcon:()=>null},'./artwork':{TvArtwork:()=>null}});
  let acquired=0;
  const carousel=await load('app/tv/featured-carousel.tsx',{'./home-cache':await import('../app/tv/home-cache.ts'),'../watch/playback-launcher':{usePlaybackLauncher:()=>null},'../acquisition-client':{},'../playback-history':{},'./controls':{TvButton:({children})=>jsx.jsx('button',{children}),TvStatus:()=>null},'./browse-model':await import('../app/tv/browse-model.ts'),'./artwork':{TvArtwork:()=>null},'./icons':{TvIcon:()=>null}});
  const browse=await load('app/tv/browse.tsx',{
    '../watch/playback-launcher':{PlaybackLauncherProvider:({children})=>jsx.jsx('div',{'data-test-launcher':'',children}),usePlaybackLauncher:()=>null},
    '../acquisition-client':{acquireWatch:()=>{acquired++;},contextFor:()=>({})},
    '../playback-history':{playbackHref:()=>'',syncPlaybackHistory:async()=>[]},
    './interface-shell':shell,'./artwork':{TvArtwork:()=>null},'./controls':{TvButton:({children,...props})=>jsx.jsx('button',{...props,children}),TvStatus:({children})=>jsx.jsx('div',{role:'alert',children})},
    './icons':{TvIcon:()=>null},'./browse-model':await import('../app/tv/browse-model.ts'),'./browse-focus':{},'./home-cache':await import('../app/tv/home-cache.ts'),'./browse-placeholder':{TvRailPlaceholder:()=>null},'./featured-carousel':carousel,
  });
  const item={tvdbId:42,mediaType:'series',name:'Fixture show',imageUrl:null,year:'2026',overview:'Overview',href:'/tv/title/series/42?season=2&episode=3',detail:'S2 E3 · Episode',progress:42,play:{title:{},target:{kind:'episode',seasonNumber:2,episodeNumber:3},label:'Resume episode'}};
  const html=renderToStaticMarkup(jsx.jsx(browse.TvBrowse,{owner:'viewer-A',heading:'Home',rails:[{id:'continue',title:'Continue Watching',items:[item]}]}));
  assert.match(html,/Resume episode.*S2 E3/);assert.match(html,/42% watched/);assert.match(html,/season=2&amp;episode=3/);assert.equal(acquired,0);
  assert.equal((html.match(/data-test-launcher/g)||[]).length,1);
  const featuredItem={...item,mediaType:'movie',tvdbId:99,name:'Featured movie',href:'/tv/title/movie/99',play:undefined};
  const home=renderToStaticMarkup(jsx.jsx(browse.TvBrowse,{owner:'viewer-A',heading:'Home',rails:[{id:'continue',title:'Continue Watching',items:[item]}],featured:[featuredItem,{...featuredItem,tvdbId:100,name:'Second feature'}]}));
  assert.match(home,/aria-roledescription="carousel"/);assert.match(home,/<h2>Featured movie<\/h2>/);assert.doesNotMatch(home,/<h2>Fixture show<\/h2>/);assert.match(home,/Next featured title/);assert.match(home,/Pause featured rotation/);assert.equal(acquired,0);
  const failed=renderToStaticMarkup(jsx.jsx(browse.TvBrowse,{owner:'viewer-A',heading:'Watchlist',rails:[],grid:{items:[],offset:0,total:0},error:true,notice:'Watchlist unavailable'}));
  assert.match(failed,/Watchlist unavailable/);assert.doesNotMatch(failed,/Your Watchlist is empty|0 saved/);
  const progressive=await load('app/tv/progressive-browse.tsx',{'./browse':browse,'./progressive-loader':{createTvBrowseLoader(){throw new Error('SSR must not fetch sections');}},'./progressive-model':await import('../app/tv/progressive-model.ts'),'./progressive-focus':{},'./home-cache':await import('../app/tv/home-cache.ts')});
  const loading=renderToStaticMarkup(jsx.jsx(progressive.TvProgressiveBrowse,{owner:'viewer-A',view:'home'}));
  assert.match(loading,/Loading your titles/);assert.match(loading,/data-tv-browse-complete="false"/);assert.doesNotMatch(loading,/No titles to show yet/);
  const listLoading=renderToStaticMarkup(jsx.jsx(progressive.TvProgressiveBrowse,{owner:'viewer-A',view:'watchlist'}));assert.doesNotMatch(listLoading,/Your Watchlist is empty|0 saved/);
});

test("TV server pages authorize first and render browsing without waiting for section data", async () => {
  const shell = await load("app/tv/interface-shell.tsx", { "./interface-model": { tvTitleHref }, "./icons": { TvIcon: () => null }, "./artwork": { TvArtwork: () => null } });
  const controls = await load('app/tv/controls.tsx',{'./icons':{TvIcon:()=>null}});
  const search = await load('app/tv/search-screen.tsx',{'./controls':controls,'./interface-shell':shell,'./secondary-navigation':{TvSecondaryNavigation:({children})=>children},'./secondary-model':await import('../app/tv/secondary-model.ts'),'./search-navigation':{installSearchKeys(){}}});
  let user = null, configured = false; const calls = [];
  const item = { mediaType: "movie", tvdbId: 42, name: "Fixture movie", imageUrl: null, year: "2026", slug: null, releaseDate: null, overview: null, score: 0 };
  const home = await load("app/tv/page.tsx", {
    "next/navigation": { redirect: path => { throw new Error(`REDIRECT ${path}`); } },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/watchlist/store": { listWatchlist: async id => { calls.push(["watchlist", id]); return [item]; } },
    "@/modules/playback/progress-store": { listPlaybackProgress: async id => { calls.push(["progress", id]); return []; } },
    "@/modules/playback/continue-store": { readContinueDismissals: async id => { calls.push(["dismissals", id]); return {}; } },
    "@/modules/tvdb/client": { TvdbClient: class { async findTitlesPage(query) { calls.push(["search", query]); return { data: [item], nextOffset: 36 }; } async discover(){ return {trendingPool:[item],newReleases:[item]}; } async getBackdrop(type,id){calls.push(['backdrop',type,id]);return {imageUrl:'https://example.test/backdrop.jpg'};} } },
    "@/modules/tvdb/config": { getTvdbConfiguration: () => ({ configured }) },
    "@/modules/discovery/trending": {rankTrending:items=>items}, "@/modules/discovery/household": {householdPlays:async()=>({current:[],previous:[]})},
    "@/modules/runtime": { getRuntimeBindings: () => ({}) }, "@/modules/persistence": {},
    "../home-personal-rows": { watchlistCatalogItem: value => [value], resolveContinueWatching: async () => [] },
    "./interface-shell": shell, "./interface-settings": { TvSettingsScreen: () => jsx.jsx("button", { children: "Sign out" }) },'./search-screen':search,
    "./interface-model": { tvView, boundedPage, tvTitleHref },
    "./browse-model": await import('../app/tv/browse-model.ts'),
    "./browse": { TvBrowse: ({rails,grid,heading}) => jsx.jsxs('section',{children:[jsx.jsx('h1',{children:heading}),...[...(grid?.items || []),...rails.flatMap(rail=>rail.items)].map(item=>jsx.jsx('a',{href:item.href,children:item.name},item.tvdbId))]}) },
    "./progressive-browse":{TvProgressiveBrowse:({owner,view})=>jsx.jsx('section',{'data-owner':owner,'data-view':view,children:'Loading your titles…'})},
  });
  const page = params => home.default({ searchParams: Promise.resolve(params) });
  await assert.rejects(page({}), /REDIRECT \/login/); assert.deepEqual(calls, []);
  user = { id: "viewer-A", displayName: "Viewer", role: "member" };
  let html = renderToStaticMarkup(await page({}));
  assert.deepEqual(calls, []);
  assert.match(html, /Loading your titles/); assert.match(html, /TV navigation/);assert.match(html,/data-owner="viewer-A"/); assert.doesNotMatch(html, /DesktopFeatured|CatalogHeader/);
  calls.length = 0; html = renderToStaticMarkup(await page({ view: "search", q: "fixture" }));
  assert.deepEqual(calls, [["search", "fixture"]]); assert.match(html, /Next results/);
  calls.length = 0; await page({ view: "settings" }); assert.deepEqual(calls, []);
  calls.length = 0; await page({ view: "watchlist" }); assert.deepEqual(calls, []);
  calls.length = 0; configured = true; await page({view:'movie'});
  assert.deepEqual(calls,[]);
});

test("TV playback controls share one launcher and omit desktop maintenance/download actions", async () => {
  const marker = name => () => jsx.jsx("button", { children: name });
  const history = { playbackKey: () => "movie:42", readPlaybackHistory: () => [], subscribePlaybackHistory: () => () => {}, syncPlaybackHistory: async () => [], resumable: () => false };
  const tvControls = await load('app/tv/title-controls.tsx',{'./controls':{TvButton:props=>jsx.jsx('button',{disabled:props.disabled||props.busy,children:props.children}),TvStatus:({children,error})=>jsx.jsx('p',{role:error?'alert':'status',children})},'./icons':{TvIcon:()=>null},'../watchlist-button':{WatchlistButton:marker('Watchlist')}});
  const tvPreparation = await load('app/tv/title-preparation.tsx',{'./title-preparation-lock.ts':await import('../app/tv/title-preparation-lock.ts')});
  const playbackUi = await load("app/title-actions.tsx", {
    "./downloads/download-button": { DownloadButton: marker("Download") },
    "./playback-version-maintenance": { PlaybackVersionMaintenance: marker("Versions") },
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
  });
  const title = { tvdbId: 42, mediaType: "movie", name: "Fixture", year: "2026" };
  const tree = jsx.jsx(playbackUi.TitlePlaybackProvider, { children: [jsx.jsx(playbackUi.TitleActions, { title, variant: "tv" }, "title"), jsx.jsx(playbackUi.EpisodeActions, { title, target: { kind: "episode", seasonNumber: 1, episodeNumber: 1 }, variant: "tv" }, "episode")] });
  const html = renderToStaticMarkup(tree);
  assert.equal((html.match(/data-test-launcher/g) || []).length, 1);
  assert.match(html, /Loading playback/); assert.match(html, /Watchlist/);
  assert.doesNotMatch(html, /Download|Versions|Playlist|title-management/);
  const standard = renderToStaticMarkup(jsx.jsx(playbackUi.TitleActions, { title }));
  assert.match(standard, /Download/); assert.match(standard, /Versions/);
  const props={episodeKey:'1:1',label:'Play',loaded:true,blocked:false,restart:false,available:true,completed:false,marking:false,progress:null,message:'https://example.invalid/private-source',onPlay(){},onCancel(){},onWatched(){}};
  const preparing=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,watching:true,failure:null}));
  assert.match(preparing,/Cancel preparation/);assert.doesNotMatch(preparing,/example.invalid|private-source/);
  const failed=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,watching:false,failure:'play'}));
  const completed=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,completed:true,watching:false,failure:null}));assert.match(completed,/Mark unwatched/);assert.match(completed,/>Watched</);
  const waiting=renderToStaticMarkup(jsx.jsx(tvControls.TvEpisodeActionBar,{...props,loaded:false,watching:false,failure:null}));assert.match(waiting,/Loading status/);assert.match(waiting,/Loading viewing progress/);
  const toolbar=renderToStaticMarkup(jsx.jsx(tvControls.TvTitleActionBar,{...props,title,label:'Resume S1 E2',restart:true,watching:false,canMark:true,watchedLabel:'Mark watched',failure:null}));assert.match(toolbar,/Resume S1 E2.*Watchlist.*Mark watched.*Start over/);assert.doesNotMatch(toolbar,/title-library/);
  assert.match(failed,/Try playback again/);assert.match(failed,/role="alert"/);assert.doesNotMatch(failed,/private-source/);
});

test("TV title pages validate identity, scope progress, and bound episode rendering", async () => {
  const { preferredSeason } = await import("../app/title/episode-season.ts");
  let user = null; const calls = [];
  const title = { mediaType: "series", tvdbId: 42, name: "Fixture series", overview:"A long synopsis. ".repeat(50), year: "2026", imageUrl: null, genres: [], runtime: 45, seasons: [{ seasonNumber: 1, episodes: Array.from({ length: 40 }, (_, index) => ({ tvdbId: index + 100, seasonNumber: 1, episodeNumber: index + 1, name: `Episode ${index + 1}`, aired: "2026-01-01" })) }] };
  const wrapper = ({ children }) => jsx.jsx("div", { children });
  const screen = await load('app/tv/title-screen.tsx',{
    '../title-actions':{TitleActions:({variant})=>jsx.jsx('button',{children:`Primary ${variant}`}),EpisodeActions:({target})=>jsx.jsx('button',{'data-test-episode':target.episodeNumber,children:'Play'}),TitlePlaybackProvider:wrapper},
    '../library-status':{LibraryStatusProvider:wrapper},'./interface-model':{tvTitleHref},'./artwork':{TvArtwork:()=>null},'./controls':{TvStatus:({children})=>jsx.jsx('p',{children})},'./title-navigation':{TvTitleNavigation:wrapper,TvTitleBack:({fallback})=>jsx.jsx('a',{href:fallback,children:'Back'})},
    './title-model':await import('../app/tv/title-model.ts'),
  });
  const page = await load("app/tv/title/[mediaType]/[tvdbId]/page.tsx", {
    "next/navigation": { notFound: () => { throw new Error("NOT FOUND"); }, redirect: () => { throw new Error("REDIRECT"); } },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/playback/progress-store": { listPlaybackProgress: async id => { calls.push(["progress", id]); return []; } },
    "@/modules/tvdb/client": { TvdbClient: class { async getTitle(type, id) { calls.push(["title", type, id]); return title; } async getBackdrop(){return null;} }, TvdbError: class extends Error {} },
    "../../../../title-actions": { TitleActions: ({ variant }) => jsx.jsx("button", { children: `Primary ${variant}` }), EpisodeActions: ({ target }) => jsx.jsx("button", { "data-test-episode": target.episodeNumber, children: "Play" }), TitlePlaybackProvider: wrapper },
    "../../../../library-status": { LibraryStatusProvider: wrapper },
    "../../../../title/episode-season": { preferredSeason },
    "../../../interface-shell": { TvShell: wrapper },
    "../../../interface-model": { boundedPage, tvTitleHref },
    '../../../title-screen':screen,
    '../../../title-model':await import('../app/tv/title-model.ts'),
  });
  const render = (params = { mediaType: "series", tvdbId: "42" }, search = {}) => page.default({ params: Promise.resolve(params), searchParams: Promise.resolve(search) });
  await assert.rejects(render(), /REDIRECT/); assert.deepEqual(calls, []);
  user = { id: "viewer-B" }; await assert.rejects(render({ mediaType: "book", tvdbId: "42" }), /NOT FOUND/); assert.deepEqual(calls, []);
  let html = renderToStaticMarkup(await render());
  assert.deepEqual(calls, [["title", "series", 42], ["progress", "viewer-B"]]);
  assert.equal((html.match(/data-test-episode/g) || []).length, 18); assert.match(html, /Primary tv/);assert.doesNotMatch(html,/Read full synopsis|title-synopsis/); assert.match(html, /Next episodes/);
  html = renderToStaticMarkup(await render(undefined, { season: "1", episode: "40" }));
  assert.equal((html.match(/data-test-episode/g) || []).length, 4); assert.match(html, /Continue with Episode 40/);
  html = renderToStaticMarkup(await render(undefined, { page: "999999" }));
  assert.equal((html.match(/data-test-episode/g) || []).length, 4);
  title.seasons.push({seasonNumber:0,episodes:[{tvdbId:900,seasonNumber:0,episodeNumber:1,name:'A special',aired:'2026-01-01'}]},{seasonNumber:3,episodes:[]});
  html=renderToStaticMarkup(await render(undefined,{season:'0'}));
  assert.match(html,/Specials/);assert.match(html,/S0 E1/);assert.equal((html.match(/data-test-episode/g)||[]).length,1);
  html=renderToStaticMarkup(await render(undefined,{season:'3'}));assert.match(html,/No episodes are available for this season/);
});
