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
    './title/season-selection':{useSeasonSelection:()=>null},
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
