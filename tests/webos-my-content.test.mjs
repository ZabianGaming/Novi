import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const dir = new URL("../installer/webos/standalone/", import.meta.url);

async function playerHarness() {
  const source = await readFile(new URL("player.js", dir), "utf8");
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      hidden: false, paused: true, currentTime: 0, duration: 600, readyState: 2, style: { setProperty() {} }, textContent: "",
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      focus() {}, setAttribute() {}, addEventListener() {}, canPlayType: () => "probably",
      showModal() { this.open = true; }, close() { this.open = false; },
      load() {}, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; }, removeAttribute() { delete this.src; },
      appendChild() {},
    });
    return elements.get(id);
  };
  let tick;
  const sandbox = {
    window: { addEventListener() {} }, document: { getElementById: element, addEventListener() {}, createElement: () => ({ track: {}, remove() {} }) },
    URL, URLSearchParams, AbortController, Blob, crypto,
    localStorage: { getItem: (key) => key === "novi.tv.playback-device" ? "device_" + "a".repeat(32) : null, setItem() {} },
    screen: { width: 1920, height: 1080 }, matchMedia: () => ({ matches: false }),
    setTimeout: () => 0, clearTimeout() {}, setInterval(fn) { tick = fn; return 1; }, clearInterval() {},
  };
  vm.runInNewContext(source, sandbox);
  const calls = [];
  const api = async (op, body, _signal, query) => {
    calls.push({ op, body, query });
    if (op === "resolve") return { sourceId: "source_torbox_web_12_0", canonicalItemId: "item_custom_web_12_0" };
    if (op === "delivery") return body.providerStreaming
      ? { streamUrl: "https://flux-1.wnam.tb-cdn.io/s/playlist.m3u8", playSessionId: "session_converted", refreshAfterSeconds: 900, providerStreaming: true }
      : { streamUrl: "https://media.example/clip.mp4", playSessionId: "session_custom", refreshAfterSeconds: 3000 };
    return {};
  };
  let closed = 0;
  const player = sandbox.window.createNoviPlayer(api, () => {}, () => {}, () => true, () => { closed++; });
  return { player, calls, element, tick: () => tick, closed: () => closed };
}

test("TV plays a My Content video without catalog lookups, resume or progress", async () => {
  const harness = await playerHarness();
  harness.player.openCustom({ id: "web:12:0", title: "Birthday party", href: "/watch/web/12/0" }, {});
  await new Promise((resolve) => setImmediate(resolve));
  const ops = harness.calls.map((call) => call.op);
  assert.deepEqual(ops, ["register", "resolve", "delivery"]);
  assert.equal(harness.calls[1].body.href, "/watch/web/12/0");
  assert.equal(harness.calls[2].query.id, "item_custom_web_12_0");
  assert.equal(harness.calls[2].body.sourceId, "source_torbox_web_12_0");
  assert.equal(harness.element("player-title").textContent, "Birthday party");
  assert.equal(harness.element("player-replace").hidden, true, "custom videos have no other versions");
  assert.equal(harness.element("player-captions").hidden, true, "custom videos have no captions");
  const video = harness.element("player-video");
  assert.equal(video.src, "https://media.example/clip.mp4");
  video.oncanplay?.(); video.onplaying?.(); video.currentTime = 120;
  harness.tick()();
  await new Promise((resolve) => setImmediate(resolve));
  const later = harness.calls.map((call) => call.op);
  assert.ok(!later.includes("progress"), later.join(","));
  assert.ok(!later.includes("captions"));
  assert.ok(!later.includes("resume") && !later.includes("acquire"));
});

test("a regular title after a My Content video gets its replace and captions controls back", async () => {
  const harness = await playerHarness();
  harness.player.openCustom({ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }, {});
  await new Promise((resolve) => setImmediate(resolve));
  harness.player.open({ tvdbId: 7, mediaType: "movie", name: "Example" }, {});
  assert.equal(harness.element("player-replace").hidden, false);
  assert.equal(harness.element("player-captions").hidden, false);
});

test("the TV app has a My Content view that opens videos in the custom player", async () => {
  const [html, launcher, build] = await Promise.all([readFile(new URL("index.html", dir), "utf8"), readFile(new URL("launcher.js", dir), "utf8"), readFile(new URL("../../../scripts/build-webos.mjs", dir), "utf8")]);
  assert.match(html, /<button data-view="my-content" aria-label="My Content">/);
  assert.match(launcher, /authorized\("my-content", signal\)/);
  assert.match(launcher, /player\.openCustom\(item, button\)/);
  assert.match(launcher, /\["home", "search", "movie", "series", "watchlist", "playlists", "my-content", "settings"\]/);
  assert.match(build, /0\.6\.38/);
});

test("a My Content video that cannot play does not suggest the hidden version button", async () => {
  const harness = await playerHarness();
  harness.player.openCustom({ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }, {});
  await new Promise((resolve) => setImmediate(resolve));
  const video = harness.element("player-video");
  video.getAttribute = () => video.src;
  video.onerror(); // first failure: tries TorBox conversion
  await new Promise((resolve) => setImmediate(resolve));
  video.onerror();
  assert.equal(harness.element("player-notice").textContent, "This video could not play in this TV's player.");
});

test("the TV shows collection posters and opens each collection as its own page", async () => {
  const launcher = await readFile(new URL("launcher.js", dir), "utf8");
  const body = launcher.slice(launcher.indexOf("function loadMyContent("), launcher.indexOf("function loadPlaylists("));
  assert.match(body, /\(data\.collections \|\| \[\]\)\.filter\(function \(collection\) \{ return collection\.items && collection\.items\.length; \}\)/);
  assert.match(body, /"art full-poster"/);
  assert.match(body, /View all content/);
  assert.match(body, /openMyContentPage\(/);
  const page = launcher.slice(launcher.indexOf("function openMyContentPage("));
  assert.match(page, /image\("playlist-page-art", /);
  assert.match(page, /"art custom-art"/);
  assert.match(page, /imageUrl: item\.imageUrl/);
  assert.match(page, /player\.openCustom\(/);
  assert.match(launcher, /function artworkUrl\(value\) \{[^}]*origin \+ value/);
});

test("the TV collection page shows the collection's description", async () => {
  const launcher = await readFile(new URL("launcher.js", dir), "utf8");
  assert.match(launcher, /function openMyContentPage\(title, description, items, wallpaper, opener\)/);
  assert.match(launcher, /openMyContentPage\(collection\.name, collection\.description, collection\.items, /);
  assert.match(launcher, /playlistPageStatus\.textContent = items\.length \? \[description, collectionSummary\(items\)\]\.filter\(Boolean\)\.join\(" \\u00b7 "\) : "No videos yet\.";/);
});

async function openFailing() {
  const harness = await playerHarness();
  harness.player.openCustom({ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }, {});
  await new Promise((resolve) => setImmediate(resolve));
  const video = harness.element("player-video");
  video.getAttribute = () => video.src;
  return { harness, video };
}
const deliveries = (harness) => harness.calls.filter((call) => call.op === "delivery");

test("a My Content video the TV can't decode switches to TorBox's converted stream", async () => {
  const { harness, video } = await openFailing();
  video.onerror();
  assert.equal(harness.element("player-notice").textContent, "Preparing a compatible TorBox stream from this same file...");
  await new Promise((resolve) => setImmediate(resolve));
  const [direct, converted] = deliveries(harness);
  assert.equal(direct.body.providerStreaming, undefined);
  assert.equal(converted.body.providerStreaming, true);
  assert.equal(converted.query.id, "item_custom_web_12_0");
  assert.equal(video.src, "https://flux-1.wnam.tb-cdn.io/s/playlist.m3u8");
  assert.ok(harness.calls.some((call) => call.op === "stop" && call.query?.id === "session_custom"), "the direct session is released");
});

test("conversion is tried once; a converted stream that also fails shows the error", async () => {
  const { harness, video } = await openFailing();
  video.onerror();
  await new Promise((resolve) => setImmediate(resolve));
  video.onerror();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deliveries(harness).length, 2);
  assert.equal(harness.element("player-notice").textContent, "This video could not play in this TV's player.");
});

test("a video track the TV can't decode (sound but no picture) also switches to conversion", async () => {
  const { harness, video } = await openFailing();
  video.videoWidth = 0;
  video.onplaying();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deliveries(harness).length, 2);
  assert.equal(deliveries(harness)[1].body.providerStreaming, true);
});

test("a regular title never asks for conversion on error", async () => {
  const harness = await playerHarness();
  harness.player.open({ tvdbId: 7, mediaType: "movie", name: "Example" }, {});
  await new Promise((resolve) => setImmediate(resolve));
  const video = harness.element("player-video");
  video.getAttribute = () => video.src;
  video.onerror?.();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!harness.calls.some((call) => call.op === "delivery" && call.body?.providerStreaming));
});

/** Pulls ES5 helper functions out of the launcher so they can run here. */
async function launcherHelpers(names) {
  const launcher = (await readFile(new URL("launcher.js", dir), "utf8")).replace(/\r\n/g, "\n");
  const sources = names.map((name) => {
    const start = launcher.indexOf(`  function ${name}(`);
    assert.ok(start > 0, name);
    const end = launcher.indexOf("\n  }\n", start) + 4;
    return launcher.slice(start, end);
  });
  return new Function(`${sources.join("\n")}; return { ${names.join(", ")} };`)();
}

test("TV runtimes read H:MM:SS, or M:SS under an hour, and collections total them", async () => {
  const { runtimeLabel, collectionSummary } = await launcherHelpers(["runtimeLabel", "collectionSummary"]);
  assert.equal(runtimeLabel(4831), "1:20:31");
  assert.equal(runtimeLabel(185), "3:05");
  assert.equal(runtimeLabel(null), "");
  assert.equal(collectionSummary([{ durationSeconds: 3600 }, { durationSeconds: 905 }]), "2 videos \u00b7 1:15:05");
  assert.equal(collectionSummary([{ durationSeconds: 60 }]), "1 video \u00b7 1:00");
  assert.equal(collectionSummary([{ durationSeconds: 60 }, { durationSeconds: null }]), "2 videos", "no partial totals");
});

test("TV collection cards fill their poster and show the name and runtime underneath", async () => {
  const launcher = await readFile(new URL("launcher.js", dir), "utf8");
  const css = await readFile(new URL("launcher.css", dir), "utf8");
  const body = launcher.slice(launcher.indexOf("function loadMyContent("), launcher.indexOf("function artworkUrl("));
  assert.match(body, /"art full-poster custom-poster"/);
  assert.match(body, /addCaption\(button, collection\.name, collectionSummary\(collection\.items\)\)/);
  assert.match(css, /\.full-poster\.custom-poster img \{ object-fit: cover; \}/);
  assert.doesNotMatch(css, /inset: 0/, "Chromium 68 has no inset shorthand");
});

test("TV collection pages show the selected video in a fixed information area", async () => {
  const launcher = await readFile(new URL("launcher.js", dir), "utf8");
  const html = await readFile(new URL("index.html", dir), "utf8");
  const css = await readFile(new URL("launcher.css", dir), "utf8");
  assert.match(html, /<div id="playlist-page-info" aria-live="polite" hidden><h2 id="playlist-page-item"><\/h2><p id="playlist-page-item-meta"><\/p><\/div>/);
  const page = launcher.slice(launcher.indexOf("function openMyContentPage("), launcher.indexOf("function loadPlaylists("));
  assert.match(page, /playlistPage\.classList\.add\("media-page"\)/);
  assert.match(page, /button\.addEventListener\("focus", function \(\) \{ showMyContentItem\(item, wallpaper\); \}\)/);
  assert.match(launcher, /playlistPage\.classList\.remove\("media-page"\)/, "ordinary playlists keep their layout");
  assert.match(launcher, /byId\("playlist-page-item-meta"\)\.textContent = \[runtimeLabel\(item\.durationSeconds\), addedLabel\(item\.addedAt\)\]/);
  assert.match(css, /#playlist-page\.media-page \.playlist-page-head \{ position: fixed;/);
  assert.match(launcher, /mediaHead\.offsetHeight \+ 12/, "focused cards scroll clear of the information area");
});
