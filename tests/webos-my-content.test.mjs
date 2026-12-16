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

test("TV plays a My Content video without catalog lookups or catalog progress", async () => {
  const harness = await playerHarness();
  harness.player.openCustom({ id: "web:12:0", title: "Birthday party", href: "/watch/web/12/0" }, {});
  await new Promise((resolve) => setImmediate(resolve));
  const ops = harness.calls.map((call) => call.op);
  assert.deepEqual(ops, ["register", "resolve", "delivery"]);
  assert.equal(harness.calls[1].body.href, "/watch/web/12/0");
  assert.equal(harness.calls[2].query.id, "item_custom_web_12_0");
  assert.equal(harness.calls[2].body.sourceId, "source_torbox_web_12_0");
  assert.equal(harness.element("player-title").textContent, "Birthday party");
  assert.equal(harness.element("player-episode").hidden, true, "no season or episode line for My Content");
  assert.equal(harness.element("player-replace").hidden, true, "custom videos have no other versions");
  assert.equal(harness.element("player-captions").hidden, true, "custom videos have no captions");
  const video = harness.element("player-video");
  assert.equal(video.src, "https://media.example/clip.mp4");
  video.onloadedmetadata?.(); video.onplaying?.(); video.currentTime = 120;
  harness.tick()();
  await new Promise((resolve) => setImmediate(resolve));
  const later = harness.calls.map((call) => call.op);
  assert.ok(!later.includes("progress"), later.join(","));
  const saved = harness.calls.find((call) => call.op === "custom-progress");
  assert.deepEqual(JSON.parse(JSON.stringify(saved.body)), { id: "web:12:0", positionSeconds: 120, durationSeconds: 600, ended: false }, "its own progress is saved");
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
  assert.match(launcher, /player\.openCustom\(item, button, startAt, function \(id, saved\) \{ customProgress\[id\] = saved; \}\)/);
  assert.match(launcher, /\["home", "search", "movie", "series", "watchlist", "playlists", "my-content", "settings"\]/);
  assert.match(build, /0\.6\.45/);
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
  assert.match(page, /playCustom\(item, button, 0\)/);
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
  assert.match(page, /button\.addEventListener\("focus", function \(\) \{\s+markProgress\(button, item\);\s+showMyContentItem\(item, wallpaper\);/);
  assert.match(launcher, /playlistPage\.classList\.remove\("media-page"\)/, "ordinary playlists keep their layout");
  assert.match(launcher, /byId\("playlist-page-item-meta"\)\.textContent = \[progressLabel\(item\), addedLabel\(item\.addedAt\)\]/);
  assert.match(css, /#playlist-page\.media-page \.playlist-page-head \{ position: fixed;/);
  assert.match(launcher, /mediaHead\.offsetHeight \+ 12/, "focused cards scroll clear of the information area");
});

test("TV My Content videos start where you left off and save their own place", async () => {
  const harness = await playerHarness();
  const heard = [];
  harness.player.openCustom({ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }, {}, 300, (id, saved) => heard.push([id, saved]));
  await new Promise((resolve) => setImmediate(resolve));
  const delivery = harness.calls.find((call) => call.op === "delivery");
  assert.equal(delivery.body.startPositionSeconds, 300);
  const video = harness.element("player-video");
  video.onloadedmetadata(); video.oncanplay(); video.onplaying(); video.currentTime = 330;
  harness.tick()();
  video.onended();
  await new Promise((resolve) => setImmediate(resolve));
  const saves = harness.calls.filter((call) => call.op === "custom-progress");
  assert.equal(saves.at(-1).body.ended, true, "finishing is saved");
  assert.equal(saves.at(-1).body.positionSeconds, 600);
  assert.deepEqual(JSON.parse(JSON.stringify(heard.at(-1))), ["web:12:0", { positionSeconds: 600, durationSeconds: 600, completed: true }]);
});

test("TV saves at most every five seconds while playing", async () => {
  const harness = await playerHarness();
  harness.player.openCustom({ id: "web:12:0", title: "Clip", href: "/watch/web/12/0" }, {}, 0);
  await new Promise((resolve) => setImmediate(resolve));
  const video = harness.element("player-video");
  video.onloadedmetadata(); video.onplaying();
  video.currentTime = 40; harness.tick()();
  video.currentTime = 41; harness.tick()();
  assert.equal(harness.calls.filter((call) => call.op === "custom-progress").length, 1);
});

test("TV My Content offers Resume or Start over and shows progress on cards", async () => {
  const launcher = (await readFile(new URL("launcher.js", dir), "utf8")).replace(/\r\n/g, "\n");
  const pick = (name) => { const start = launcher.indexOf(`  function ${name}(`); return launcher.slice(start, launcher.indexOf("\n  }\n", start) + 4); };
  const { resumeAt, progressLabel } = new Function("customProgress", `${pick("runtimeLabel")}\n${pick("resumeAt")}\n${pick("progressLabel")}; return { resumeAt, progressLabel };`)({
    "web:1:0": { positionSeconds: 725, durationSeconds: 4831, completed: false },
    "web:2:0": { positionSeconds: 4831, durationSeconds: 4831, completed: true },
    "web:3:0": { positionSeconds: 3, durationSeconds: 60, completed: false },
  });
  assert.equal(resumeAt("web:1:0"), 725);
  assert.equal(resumeAt("web:2:0"), 0, "finished videos start over");
  assert.equal(resumeAt("web:3:0"), 0, "a few seconds is not worth resuming");
  assert.equal(progressLabel({ id: "web:1:0", durationSeconds: 4831 }), "12:05 of 1:20:31");
  assert.equal(progressLabel({ id: "web:2:0", durationSeconds: 4831 }), "Watched \u00b7 1:20:31");
  assert.equal(progressLabel({ id: "web:9:0", durationSeconds: 61 }), "1:01");
  const page = launcher.slice(launcher.indexOf("function openMyContentPage("), launcher.indexOf("function loadPlaylists("));
  assert.match(page, /if \(resumeAt\(item\.id\)\) chooseStart\(item, button\);/);
  assert.match(page, /markProgress\(button, item\);/);
  assert.match(launcher, /customProgress = data\.progress && typeof data\.progress === "object" \? data\.progress : \{\};/);
  const player = await readFile(new URL("player.js", dir), "utf8");
  assert.match(player, /call\("custom-progress", \{ id: current\.item\.id, positionSeconds: position, durationSeconds: duration, ended: !!ended \}, null\)/);
});

test("TV My Content asks Resume, Start over or Cancel in a popup (issue #41)", async () => {
  const launcher = (await readFile(new URL("launcher.js", dir), "utf8")).replace(/\r\n/g, "\n");
  const html = await readFile(new URL("index.html", dir), "utf8");
  const css = await readFile(new URL("launcher.css", dir), "utf8");
  assert.match(html, /<dialog id="resume-choice" aria-labelledby="resume-choice-heading" aria-describedby="resume-choice-detail">/);
  assert.match(html, /<button id="resume-choice-resume" type="button"><\/button><button id="resume-choice-restart" type="button">Start over<\/button><button id="resume-choice-cancel" type="button">Cancel<\/button>/);
  assert.match(css, /#resume-choice::backdrop \{ background: rgba\(0,0,0,\.7\); \}/);
  const keys = launcher.slice(launcher.indexOf("    if (resumeChoice.open) {"), launcher.indexOf("    if (picker.open) {"));
  assert.ok(keys.length > 0 && launcher.indexOf("if (resumeChoice.open)") < launcher.indexOf("if (playlistPage.open)"), "the popup takes keys before the page under it");
  assert.match(keys, /isBack\(code\) \|\| code === 413\) \{ event\.preventDefault\(\); closeResumeChoice\(true\); \}/);
  assert.match(launcher, /closeResumeChoice\(\);\s+playlistPage\.close\(\);/, "leaving the page closes the popup");
  const start = launcher.indexOf("  var resumeChoice = ");
  const body = launcher.slice(start, launcher.indexOf("\n", launcher.indexOf('resumeChoice.addEventListener("cancel"', start)));
  const elements = {};
  const element = (id) => elements[id] || (elements[id] = { id, textContent: "", focus() { context.focused = id; } });
  const played = [];
  const card = { id: "card" };
  const context = {
    document: { body: { contains: (node) => node === card } },
    byId: element,
    resumeAt: () => 725, progressLabel: () => "12:05 of 1:20:31", runtimeLabel: (seconds) => seconds === 725 ? "12:05" : String(seconds),
    playCustom: (item, button, at) => played.push([item.id, button, at]),
    focus(button) { context.focused = button; },
  };
  const dialog = element("resume-choice");
  Object.assign(dialog, { open: false, showModal() { dialog.open = true; }, close() { dialog.open = false; }, addEventListener(type, listener) { dialog.listener = listener; } });
  vm.runInNewContext(body + "\nthis.chooseStart = chooseStart;", context);
  const item = { id: "web:1:0", title: "Clip" };
  context.chooseStart(item, card);
  assert.equal(dialog.open, true);
  assert.equal(elements["resume-choice-heading"].textContent, "Clip");
  assert.equal(elements["resume-choice-detail"].textContent, "You stopped at 12:05 of 1:20:31.");
  assert.equal(elements["resume-choice-resume"].textContent, "Resume from 12:05");
  assert.equal(context.focused, "resume-choice-resume", "Resume is focused first");
  elements["resume-choice-cancel"].onclick();
  assert.equal(dialog.open, false);
  assert.equal(context.focused, card, "Cancel goes back to the card");
  assert.deepEqual(played, []);
  context.chooseStart(item, card);
  elements["resume-choice-resume"].onclick();
  context.chooseStart(item, card);
  elements["resume-choice-restart"].onclick();
  assert.deepEqual(played, [["web:1:0", card, 725], ["web:1:0", card, 0]]);
  context.chooseStart(item, card);
  let prevented = false;
  dialog.listener({ preventDefault() { prevented = true; } });
  assert.ok(prevented && !dialog.open, "Escape cancels without closing the page under it");
});

test("the TV overlay shows Sx Ey under the show title for episodes (issue #24)", async () => {
  const harness = await playerHarness();
  harness.player.open({ tvdbId: 7, mediaType: "series", name: "Bluey", season: 2, episode: 5, episodeName: "Dad Baby" }, {});
  assert.equal(harness.element("player-title").textContent, "Bluey");
  assert.equal(harness.element("player-episode").textContent, "S2 E5 \u00b7 Dad Baby");
  assert.equal(harness.element("player-episode").hidden, false);
  harness.player.open({ tvdbId: 8, mediaType: "series", name: "Bluey", season: 0, episode: 1, episodeName: null }, {});
  assert.equal(harness.element("player-episode").textContent, "S0 E1", "specials and unnamed episodes still show the numbers");
  harness.player.open({ tvdbId: 9, mediaType: "movie", name: "Example", season: null, episode: null }, {});
  assert.equal(harness.element("player-title").textContent, "Example");
  assert.equal(harness.element("player-episode").hidden, true, "movies have no episode line");
  const html = await readFile(new URL("index.html", dir), "utf8");
  assert.match(html, /<div class="player-heading"><h2 id="player-title"><\/h2><p id="player-episode" hidden><\/p><\/div>/);
});
