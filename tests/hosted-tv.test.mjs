import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { hostedTvDocument } from "../app/tv/hosted-document.ts";
import * as genres from "../modules/tvdb/genres.ts";
import * as release from "../modules/tvdb/release.ts";
import { episodeSuccessor } from "../modules/playback/episode-successor.ts";
import * as httpProblem from "../modules/http/problem.ts";
import * as continueDismissals from "../modules/playback/continue-dismissals.ts";

test("hosted TV uses canonical packaged markup without exposing a session token", async () => {
  const template = await readFile(new URL("../installer/webos/standalone/index.html", import.meta.url), "utf8");
  const html = hostedTvDocument(template, 'viewer</script>');
  assert.match(html, /src="\/tv\/assets\/player.js"/);
  assert.match(html, /src="\/tv\/assets\/launcher.js"/);
  assert.match(html, /href="\/tv\/assets\/launcher.css"/);
  assert.match(html, /hosted:true/);
  assert.doesNotMatch(html, /viewer<\/script>|src="config.js"|access_token/);
  for (const id of ['sidebar', 'episode-list', 'player-video', 'search', 'recent-searches', 'season-mark', 'playlist-page-back', 'playlist-new-form', 'continue-title']) {
    assert.ok(html.includes(`id="${id}"`));
  }
});

test("TV genre pages exhaust the current sorted pool before advancing the provider page", async () => {
  const source = await readFile(new URL("../modules/tvdb/client.ts", import.meta.url), "utf8");
  const scope = { exports: {}, fetch, require: name => name === "@/modules/http/problem" ? httpProblem : name === "./genres.ts" ? genres : name === "./release.ts" ? release : {} };
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, scope);
  const client = new scope.exports.TvdbClient();
  const record = id => ({ id, name: "Movie " + id, image: "https://artworks.thetvdb.com/poster.jpg", score: id });
  client.get = async path => {
    assert.match(path, /^movies\/filter\?/);
    const page = Number(new URL(path, "https://fixture.test").searchParams.get("page"));
    return page === 0 ? [record(1), record(2), record(3)] : page === 1 ? [record(4)] : [];
  };
  const first = await client.browseTvGenrePage(["action"], "movie", 0, 0, 2);
  assert.equal(Array.from(first.items, item => item.tvdbId).join(","), "3,2");
  assert.equal(first.nextCursor, "0:2");
  const tail = await client.browseTvGenrePage(["action"], "movie", 0, 2, 2);
  assert.equal(tail.items[0].tvdbId, 1);
  assert.equal(tail.nextCursor, "1:0");
  const next = await client.browseTvGenrePage(["action"], "movie", 1, 0, 2);
  assert.equal(next.items[0].tvdbId, 4);
  assert.equal((await client.browseTvGenrePage(["action"], "movie", 2, 0, 2)).nextCursor, null);
  client.get = async path => {
    const url = new URL(path, "https://fixture.test");
    if (url.searchParams.get("year")) {
      assert.ok(["/movies/filter", "/series/filter"].includes(url.pathname));
      const year = new Date().getUTCFullYear();
      return [
        { ...record(url.pathname === "/movies/filter" ? 1 : 2), firstAired: `${year}-01-01`, first_release: `${year}-01-01` },
        { ...record(3), firstAired: `${year + 1}-01-01`, first_release: `${year + 1}-01-01` },
      ];
    }
    assert.equal(url.pathname, "/movies/filter");
    return Number(url.searchParams.get("page")) === 0 ? Array.from({ length: 14 }, (_, index) => record(index + 1)) : [];
  };
  const discovery = await client.browseTvDiscoveryPage("movies", 0, 0);
  assert.equal(discovery.items.length, 12);
  assert.equal(discovery.nextCursor, "0:12");
  assert.equal((await client.browseTvDiscoveryPage("movies", 0, 12)).items[0].tvdbId, 13);
  assert.equal((await client.browseTvDiscoveryPage("movies", 1, 0)).nextCursor, null);
  assert.deepEqual(Array.from((await client.browseTvDiscoveryPage("releases", 0, 0)).items.slice(0, 2), item => item.mediaType), ["movie", "series"]);
});

class TorBoxClientError extends Error { constructor(message, status) { super(message); this.status = status; } }
let myContentItems = () => [{ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }];
async function handlerHarness(seasons = []) {
  let currentUser = { id: 'viewer-A', email: 'owner@example.test', app_metadata: {} }, logouts = 0, bearerCalls = 0;
  const writes = [], searches = new Map();
  const client = { rpc: async (name, body) => { writes.push({ name, body }); return { data: { id: "playlist_fixture", addedCount: 1 } }; }, auth: {
    getUser: async () => ({ data: { user: currentUser }, error: null }),
    updateUser: async ({ data }) => { currentUser.user_metadata = { ...currentUser.user_metadata, ...data }; return { error: null }; },
    signOut: async () => { logouts++; return { error: null }; },
  } };
  const config = { configured: true, url: 'https://auth.example.test', publishableKey: 'public', ownerEmail: 'owner@example.test' };
  const dependencies = {
    './player': { standalonePlayer: async (_request, _query, headers) => Response.json({ played: true }, { headers }) },
    './updates': { ReleaseAccessError: class extends Error {} },
    '@/modules/accounts/supabase-server': { createSupabaseServerClient: async () => client, withVerifiedNoviAccount: (_client, _user, fn) => fn() },
    '@/modules/accounts/supabase-config': { getSupabaseAuthConfiguration: () => config },
    '@/modules/accounts/roles': { roleForClaims: () => 'owner', isAdmin: (user) => user?.role === 'owner' || user?.role === 'admin' },
    '@supabase/supabase-js': { createClient: () => { bearerCalls++; return client; } },
    '@/modules/accounts/personal-data-cloud': { PersonalDataError: class extends Error {}, checked: ({ data }) => data },
    '@/modules/accounts/recent-searches': {
      listRecentSearches: async owner => searches.get(owner) || [],
      updateRecentSearch: async (owner, term) => { searches.set(owner, [term]); return searches.get(owner); },
    },
    '@/modules/tvdb/client': { TvdbClient: class { async getTitle() { return { name: "Example", year: "2026", seasons }; } } },
    '@/modules/tvdb/release': release,
    '@/modules/playback/episode-successor': { episodeSuccessor },
    '@/modules/my-content/library': { loadMyContent: async (admin) => ({ items: myContentItems(), collections: [], collectionsAvailable: true, admin }), loadMyContentProgress: async (userId) => ({ progress: { 'web:12:0': { positionSeconds: 60, durationSeconds: 600, completed: false, userId } }, progressAvailable: true }) },
    '@/modules/torbox/client': { TorBoxClientError },
    '@/modules/playback/continue-dismissals': continueDismissals,
  };
  const code = ts.transpileModule(await readFile(new URL('../app/api/v1/tv/standalone/handler.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const scope = { exports: {}, require: name => name === "@/modules/http/problem" ? httpProblem : dependencies[name] || {}, Response, URL };
  vm.runInNewContext(code, scope);
  return { handle: scope.exports.handleTvRequest, setUser: user => { currentUser = user; }, counts: () => ({ logouts, bearerCalls }), writes };
}

test("TV next episode follows season order and waits for the immediate episode to air", async () => {
  const episode = (tvdbId, seasonNumber, episodeNumber, aired) => ({ tvdbId, seasonNumber, episodeNumber, aired });
  const harness = await handlerHarness([
    { seasonNumber: 2, episodes: [episode(3, 2, 3, "2020-01-01"), episode(1, 2, 1, "2020-01-01"), episode(2, 2, 2, "2099-01-01")] },
    { seasonNumber: 1, episodes: [episode(10, 1, 10, "2020-01-01")] },
    { seasonNumber: 3, episodes: [episode(4, 3, 1, null)] },
  ]);
  const next = async id => (await (await harness.handle(new Request(
    "https://novi.test/api?section=next-episode&mediaType=series&tvdbId=42&episodeId=" + id,
    { headers: { authorization: "Bearer preview" } },
  ), false)).json()).next;
  assert.equal((await next(10)).tvdbId, 1);
  assert.equal(await next(1), undefined);
  assert.equal(await next(3), undefined);
});

test("TV episode autoplay defaults on and saves to the verified account", async () => {
  const harness = await handlerHarness();
  const setting = enabled => harness.handle(new Request("https://novi.test/api?section=episode-autoplay", {
    method: enabled === undefined ? "GET" : "POST",
    headers: { authorization: "Bearer preview" },
    body: enabled === undefined ? undefined : JSON.stringify({ enabled }),
  }), enabled !== undefined);
  assert.equal((await (await setting()).json()).enabled, true);
  assert.equal((await setting("false")).status, 400);
  assert.equal((await setting(false)).status, 200);
  assert.equal((await (await setting()).json()).enabled, false);
  harness.setUser({ id: "viewer-B", email: "owner@example.test", app_metadata: {} });
  assert.equal((await (await setting()).json()).enabled, true);
});

test("TV Remove from Continue Watching dismisses the title on the verified account (issue #36)", async () => {
  const harness = await handlerHarness();
  let user = { id: "viewer-A", email: "owner@example.test", app_metadata: {}, user_metadata: { novi_continue_dismissals: { "movie:7": "2026-01-01T00:00:00.000Z" } } };
  harness.setUser(user);
  const dismiss = (body, browser = false) => harness.handle(new Request("https://novi.test/api?section=continue-dismiss", {
    method: "POST",
    headers: browser ? { "X-Novi-TV-Account": "viewer-A", origin: "https://novi.test" } : { authorization: "Bearer preview" },
    body: JSON.stringify(body),
  }), true, browser);
  assert.equal((await dismiss({ mediaType: "episode", tvdbId: 42 })).status, 400);
  assert.equal((await dismiss({ mediaType: "series", tvdbId: 42, extra: true })).status, 400);
  assert.deepEqual(await (await dismiss({ mediaType: "series", tvdbId: 42 })).json(), { dismissed: true });
  const saved = user.user_metadata.novi_continue_dismissals;
  assert.equal(saved["movie:7"], "2026-01-01T00:00:00.000Z");
  assert.ok(Number.isFinite(Date.parse(saved["series:42"])));
  assert.equal((await dismiss({ mediaType: "movie", tvdbId: 9 }, true)).status, 200);
  assert.ok(user.user_metadata.novi_continue_dismissals["movie:9"]);
});

test("TV history reads and writes the verified account's recent searches", async () => {
  const harness = await handlerHarness();
  const history = (term, browser = false) => harness.handle(new Request("https://novi.test/api?section=search-history", {
    method: term === undefined ? "GET" : "POST",
    headers: browser ? { "X-Novi-TV-Account": "viewer-A", origin: "https://novi.test" } : { authorization: "Bearer preview" },
    body: term === undefined ? undefined : JSON.stringify({ query: term }),
  }), term !== undefined, browser);
  assert.equal((await history(" ")).status, 400);
  assert.deepEqual(await (await history("  Traitors  ")).json(), { queries: ["Traitors"] });
  assert.deepEqual(await (await history(undefined, true)).json(), { queries: ["Traitors"] });
  harness.setUser({ id: "viewer-B", email: "owner@example.test", app_metadata: {} });
  assert.deepEqual(await (await history()).json(), { queries: [] });
  assert.equal((await history("Wrong account", true)).status, 409);
});

test("TV creates a playlist and adds its first title in one authenticated RPC", async () => {
  const harness = await handlerHarness();
  const create = playlistName => harness.handle(new Request("https://novi.test/api?section=action", {
    method: "POST", headers: { authorization: "Bearer preview", "content-type": "application/json" },
    body: JSON.stringify({ action: "create-playlist", value: true, playlistName, mediaType: "movie", tvdbId: 42 }),
  }), true);
  assert.equal((await create("  ")).status, 400);
  assert.equal(harness.writes.length, 0);
  assert.equal((await create("  Family night  ")).status, 200);
  assert.equal(harness.writes.length, 1);
  assert.equal(harness.writes[0].name, "novi_import_playlist");
  assert.equal(harness.writes[0].body.p_name, "Family night");
  assert.equal(harness.writes[0].body.p_target_id, null);
  assert.equal(harness.writes[0].body.p_items[0].mediaId, "42");
});

test("shared TV API keeps cookie and bearer auth separate and fences changed accounts", async () => {
  const harness = await handlerHarness();
  const call = (section, browser, headers = {}, write = false) => harness.handle(new Request('https://novi.test/api?section=' + section, {
    method: write ? 'POST' : 'GET', headers,
  }), write, browser);
  let response = await call('player', false, { cookie: 'valid-cookie' });
  assert.equal(response.status, 401, 'IPK never accepts browser cookies');
  response = await call('player', false, { authorization: 'Bearer token.jwt.value' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'null');
  response = await call('player', true, { 'x-novi-tv-account': 'viewer-A' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(harness.counts().bearerCalls, 1);
  response = await call('logout', true, { origin: 'https://novi.test', 'x-novi-tv-account': 'viewer-B' }, true);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'tv_account_changed');
  for (const headers of [{ origin: 'null' }, { origin: 'https://other.test', authorization: 'Bearer anything' }, {}]) {
    response = await call('logout', true, { ...headers, 'x-novi-tv-account': 'viewer-A' }, true);
    assert.equal(response.status, 403);
  }
  assert.equal(harness.counts().logouts, 0);
  response = await call('logout', true, { origin: 'https://novi.test', 'x-novi-tv-account': 'viewer-A' }, true);
  assert.equal(response.status, 200);
  assert.equal(harness.counts().logouts, 1);
  for (const section of ['config', 'updates']) {
    response = await call(section, true, { 'x-novi-tv-account': 'viewer-A' });
    assert.equal(response.status, 400);
  }
  harness.setUser(null);
  response = await call('player', true, { 'x-novi-tv-account': 'viewer-A' });
  assert.equal(response.status, 401);
});

test("hosted client boots with cookies, omits IPK updates and recovers from account changes", async () => {
  const source = await readFile(new URL('../installer/webos/standalone/launcher.js', import.meta.url), 'utf8');
  for (const outcome of ['success', 'expired', 'changed']) {
    const elements = new Map(), requests = [], redirects = [], writes = [];
    let document;
    const element = id => {
      if (!elements.has(id)) elements.set(id, {
        id, children: [], hidden: false, style: {}, value: '',
        classList: { add() {}, remove() {}, toggle() {} },
        getBoundingClientRect: () => ({ top: 100, bottom: 140 }),
        appendChild(child) { this.children.push(child); return child; },
        setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
        getAttribute(key) { return this[key]; },
        querySelector() { return element('span-' + id); }, querySelectorAll() { return []; },
        contains(other) { return this.children.includes(other); }, closest() { return null; },
        focus() { document.activeElement = this; if (this.onfocus) this.onfocus(); },
        addEventListener() {}, scrollTo() {},
      });
      return elements.get(id);
    };
    const tabs = ['search', 'home', 'movie', 'series', 'watchlist', 'playlists', 'settings'].map(view => Object.assign(element('nav-' + view), { 'data-view': view, textContent: view }));
    element('nav').children = tabs;
    element('nav').querySelectorAll = () => tabs;
    document = { getElementById: element, createElement: () => element('created-' + elements.size), body: element('body'), activeElement: null, addEventListener() {} };
    const window = {
      NOVI_TV_CONFIG: { origin: 'https://novi.test', hosted: true, accountId: 'viewer-A' },
      location: { search: '?view=settings', pathname: '/tv/app', replace: path => redirects.push(path), reload: () => redirects.push('reload') },
      localStorage: { getItem: () => null, setItem: (...args) => writes.push(args) },
      addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false }), innerHeight: 1080, scrollY: 0,
    };
    const fetch = async (url, options) => {
      requests.push({ url, options });
      return { ok: outcome === 'success', status: outcome === 'success' ? 200 : outcome === 'expired' ? 401 : 409,
        json: async () => outcome === 'changed' ? { code: 'tv_account_changed' } : {} };
    };
    vm.runInNewContext(source, { window, document, fetch, URL, URLSearchParams, AbortController, setTimeout, clearTimeout });
    assert.equal(element('login').hidden, true);
    assert.equal(element('check-for-updates').hidden, true);
    assert.equal(element('auto-update-check').hidden, true);
    assert.equal(requests.length, 1, 'Settings reads the account preference once');
    assert.match(requests[0].url, /\/api\/v1\/tv\/browser\?section=episode-autoplay$/);
    element('signout').onclick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 2);
    assert.match(requests[1].url, /\/api\/v1\/tv\/browser\?section=logout$/);
    assert.equal(requests[1].options.credentials, 'same-origin');
    assert.equal(requests[1].options.headers.Authorization, undefined);
    assert.equal(requests[1].options.headers['X-Novi-TV-Account'], 'viewer-A');
    assert.equal(writes.length, 0, 'Browser never persists an IPK bearer token');
    assert.ok(outcome === 'changed' ? redirects.includes('reload') : redirects.some(path => path.startsWith('/login?returnTo=')));
  }
});

test("TV My Content lists saved videos and reports TorBox failures", async () => {
  const harness = await handlerHarness();
  const read = () => harness.handle(new Request("https://novi.test/api?section=my-content", { headers: { authorization: "Bearer preview" } }), false);
  const ok = await read();
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body.items, [{ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }]);
  assert.deepEqual(body.collections, []);
  assert.equal(body.admin, true, "the owner account is an administrator");
  assert.equal(body.progress["web:12:0"].positionSeconds, 60, "the viewer's own places come with the list");
  assert.equal(body.progressAvailable, true);
  myContentItems = () => { throw new TorBoxClientError("TorBox rejected the configured API key.", 502); };
  const failed = await read();
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).detail, "TorBox rejected the configured API key.");
  myContentItems = () => [];
});
