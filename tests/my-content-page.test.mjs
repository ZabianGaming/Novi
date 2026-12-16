import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { formatRuntime, myContentCardDetail, moveTo, moveBy, reorderedRefs, missingVideos, fitWithin, ARTWORK_LIMITS } from "../app/my-content/my-content-model.ts";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("cards describe the runtime and the day the video was saved", () => {
  assert.equal(myContentCardDetail({ durationSeconds: 4832, addedAt: "2026-11-07T01:43:55Z" }), "1:20:32 · Nov 7, 2026");
  assert.equal(myContentCardDetail({ durationSeconds: 185, addedAt: null }), "3:05");
  assert.equal(myContentCardDetail({ durationSeconds: null, addedAt: "2026-01-02T00:00:00Z" }), "Jan 2, 2026");
  assert.equal(myContentCardDetail({ durationSeconds: null, addedAt: "not a date" }), "");
  assert.equal(formatRuntime(3600), "1:00:00");
  assert.equal(formatRuntime(59), "0:59");
  assert.equal(formatRuntime(0), "");
});

test("My Content is reachable from desktop navigation, the account menu and Playlists", () => {
  const header = source("app/catalog-header.tsx");
  assert.match(header, /<AppLink href="\/my-content" aria-current=\{section === "my-content"/);
  assert.match(header, /"my-content"/);
  assert.match(source("app/playlists/playlist-library.tsx"), /href="\/my-content"/);
});

test("the page requires sign-in and returns to My Content", () => {
  const page = source("app/my-content/page.tsx");
  assert.match(page, /getNoviUser\(\)/);
  assert.match(page, /redirect\("\/login\?returnTo=%2Fmy-content"\)/);
});

test("reordering moves a card to where it is dropped, or one place with the keyboard", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(moveTo(order, "a", "c"), ["b", "c", "a", "d"]);
  assert.deepEqual(moveTo(order, "d", "a"), ["d", "a", "b", "c"]);
  assert.equal(moveTo(order, "a", "a"), order);
  assert.deepEqual(moveBy(order, "b", -1), ["b", "a", "c", "d"]);
  assert.deepEqual(moveBy(order, "c", 1), ["a", "b", "d", "c"]);
  assert.equal(moveBy(order, "a", -1), order, "the first card cannot move earlier");
  assert.equal(moveBy(order, "d", 1), order);
});

test("saving a new order drops removed videos and keeps ones no longer in AirLock at the end", () => {
  const refs = [{ kind: "web", id: 1, fileId: 0 }, { kind: "web", id: 9, fileId: 0, title: "Old" }, { kind: "web", id: 2, fileId: 0 }, { kind: "web", id: 3, fileId: 0 }];
  assert.deepEqual(reorderedRefs(["web:3:0", "web:1:0"], refs, ["web:9:0"]), [{ kind: "web", id: 3, fileId: 0 }, { kind: "web", id: 1, fileId: 0 }, { kind: "web", id: 9, fileId: 0, title: "Old" }]);
});

test("missing videos are listed once with every collection that lists them", () => {
  const gone = (title) => ({ id: "web:9:0", title, fileName: "gone.mp4", downloadName: "Gone", lastSeenAt: null });
  const listed = missingVideos([{ id: "c1", name: "Family", missing: [gone(null)] }, { id: "c2", name: "Trips", missing: [gone("Beach")] }, { id: "c3", name: "Empty", missing: [] }]);
  assert.deepEqual(listed, [{ ...gone("Beach"), collections: [{ id: "c1", name: "Family" }, { id: "c2", name: "Trips" }] }]);
});

test("collections are managed in place: rename, reorder with a wiggle, add from All content, delete from the editor", () => {
  const library = source("app/my-content/my-content-library.tsx");
  assert.match(library, /isAdmin\(account\)/);
  assert.match(library, /Collections need the database update\. Ask the owner to run the My Content migration\./);
  const page = source("app/my-content/collection-page.tsx");
  assert.doesNotMatch(page, /window\.confirm\(/, "deleting uses the editor's confirmation dialog");
  assert.match(page, /"Save changes"/);
  assert.match(page, /reorder\.begin\(/);
  assert.match(page, /icon="pencil"/);
  assert.match(page, /href="\/my-content\/missing"/);
  const editor = source("app/my-content/collection-editor.tsx");
  assert.doesNotMatch(editor, /Videos in this collection|Add videos|already in this collection|Custom title/);
  assert.match(editor, /Delete collection/);
  assert.match(editor, /Videos saved to AirLock or listed in another collection stay in All content/);
  const all = source("app/my-content/all-content.tsx");
  assert.match(all, /icon="plus"/);
  assert.match(all, /Add to collection/);
  const css = source("app/my-content/my-content.module.css");
  assert.match(css, /@keyframes wiggle/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\[data-reordering\] \.videoCard\{animation:none\}/);
  assert.match(css, /@media \(hover:none\)\{\.cardCorner\{opacity:1\}/, "touch screens always show the corner buttons");
  assert.doesNotMatch(css, /\.adminControls\{display:none\}/, "phones can manage collections too");
  assert.match(source("app/my-content/missing/page.tsx"), /redirect\("\/login\?returnTo=%2Fmy-content%2Fmissing"\)/);
});

test("artwork is scaled to fit its slot and never enlarged", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1920, 1080), { width: 1440, height: 1080 });
  assert.deepEqual(fitWithin(600, 900, 800, 1200), { width: 600, height: 900 });
  assert.deepEqual(fitWithin(3000, 6000, 800, 1200), { width: 600, height: 1200 });
  assert.deepEqual(fitWithin(1999, 1001, 1920, 1080), { width: 1920, height: 961 });
  assert.deepEqual(ARTWORK_LIMITS, { poster: [800, 1200], wallpaper: [1920, 1080] });
});

test("My Content shows collections first, with pages for each collection and for all content", () => {
  assert.match(source("app/my-content/all/page.tsx"), /redirect\("\/login\?returnTo=%2Fmy-content%2Fall"\)/);
  assert.match(source("app/my-content/collections/[id]/page.tsx"), /returnTo=\$\{encodeURIComponent\(`\/my-content\/collections\/\$\{id\}`\)\}/);
  assert.match(source("app/my-content/collection-page.tsx"), /This collection isn&apos;t available\./);
  const library = source("app/my-content/my-content-library.tsx");
  assert.match(library, /href="\/my-content\/all"/);
  assert.match(library, /View all content/);
  assert.match(source("app/my-content/my-content-cards.tsx"), /\/my-content\/collections\/\$\{/);
  assert.match(source("app/my-content/collection-editor.tsx"), /Artwork needs the database update\./);
  const upload = source("app/my-content/artwork-upload.ts");
  assert.match(upload, /webp = 0\.82/);
  assert.match(upload, /"image\/webp"/);
  assert.match(upload, /jpeg = 0\.85/);
});

test("My Content submits a batch with its destinations and lets the user clear finished history", async () => {
  const state = [], refs = [], requests = [];
  const deletes = [];
  const batch = (id, itemState) => ({
    id, video_ids: ["YE7VzlLtp-4"], collection_ids: [], created_at: "2026-12-15T12:00:00Z",
    items: [{ video_id: "YE7VzlLtp-4", state: itemState, collections: {} }],
  });
  let batches = [batch("failed", "failed"), batch("added", "complete"), batch("active", "downloading")];
  let effect;
  let stateIndex = 0, refIndex = 0, refreshes = 0;
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    react: {
      useId: () => "test-id",
      useState(initial) {
        const index = stateIndex++;
        if (!(index in state)) state[index] = initial;
        return [state[index], update => { state[index] = typeof update === "function" ? update(state[index]) : update; }];
      },
      useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial }; },
      useEffect(load) { effect = load; },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx }, "../app-link": {}, "../use-modal-dialog": { useModalDialog() {} },
    "./my-content.module.css": { default: {} },
  };
  const context = { exports: {}, crypto, AbortController, setTimeout: () => 0, clearTimeout() {}, require: name => dependencies[name], async fetch(path, init) {
    if (init.method === "DELETE") {
      deletes.push(path);
      batches = batches.filter(entry => path.endsWith("/failed") ? entry.id !== "failed" : entry.id === "active");
      return Response.json({ dismissed: 1 });
    }
    if (!init.method) return Response.json({ batches });
    requests.push([path, JSON.parse(init.body)]);
    return requests.length === 1 ? Response.json({ detail: "Try again" }, { status: 503 }) : Response.json({}, { status: 202 });
  } };
  vm.runInNewContext(ts.transpileModule(source("app/my-content/import-videos.tsx"), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, context);
  function elements(type) {
    stateIndex = 0; refIndex = 0;
    const tree = context.exports.ImportVideos({ open: true, collections: [{ id: "saved", name: "Saved" }], onClose() {}, onImported() { refreshes++; } });
    const found = [];
    function walk(node) {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node?.props) { if (node.type === type) found.push(node.props); walk(node.props.children); }
    }
    walk(tree);
    return found;
  }
  elements("textarea")[0].onChange({ target: { value: "https://youtu.be/YE7VzlLtp-4\nhttps://youtu.be/HF5vGPU4vUo" } });
  elements("input")[0].onChange({ target: { checked: true } });
  elements("input")[1].onChange({ target: { checked: true } });
  elements("input").find(input => input.required).onChange({ target: { value: " Batch collection " } });
  for (let attempt = 0; attempt < 2; attempt++) await elements("form")[0].onSubmit({ preventDefault() {} });
  assert.equal(requests[0][0], "/api/v1/my-content/imports");
  assert.deepEqual(requests[1], requests[0], "retry keeps the same request ID and destinations");
  assert.deepEqual(requests[0][1], { id: requests[0][1].id, links: ["https://youtu.be/YE7VzlLtp-4", "https://youtu.be/HF5vGPU4vUo"], collectionIds: ["saved"], saveToAirLock: false, newCollectionName: "Batch collection" });
  assert.equal(refreshes, 1);
  const loadHistory = async () => {
    const cleanup = effect();
    await new Promise(resolve => setImmediate(resolve));
    cleanup();
  };
  const buttons = label => elements("button").filter(button => button.children === label);
  await loadHistory();
  assert.equal(buttons("Dismiss").length, 2, "active batches have no dismiss button");
  buttons("Dismiss")[0].onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(buttons("Dismiss").length, 1);
  assert.equal(buttons("Retry").length, 0);
  buttons("Clear finished")[0].onClick();
  await new Promise(resolve => setImmediate(resolve));
  await loadHistory();
  assert.equal(buttons("Dismiss").length, 0);
  assert.equal(buttons("Clear finished").length, 0);
  assert.equal(elements("li").length, 1, "the active batch stays visible");
  assert.deepEqual(deletes, ["/api/v1/my-content/imports/failed", "/api/v1/my-content/imports"]);
});

test("artwork that finishes uploading after the editor closes still refreshes the page", () => {
  const editor = source("app/my-content/collection-editor.tsx");
  assert.match(editor, /if \(!openRef\.current\) onSaved\(\);/);
});

test("a My Content video the device can't decode falls back to TorBox conversion", () => {
  const player = source("app/watch/player.tsx");
  const recovery = player.slice(player.indexOf("recoverDirectCopy.current = "), player.indexOf("useDeliveryRenewal("));
  assert.match(recovery, /if \(!canonicalItemId\) return false;/);
  assert.match(recovery, /if \(!context\) return false;/, "finding another copy still needs a catalog title");
  assert.ok(recovery.indexOf("providerConversionTried.current.add") < recovery.indexOf("if (!context) return false;"), "conversion is tried before the context check");
});
