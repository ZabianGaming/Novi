import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { downloadAppLinks, isAppleMobile } from "../app/downloads/app-links.ts";

test("direct download controls hand the original CDN URL to Safari/VLC and allow renewal", async () => {
  const slots = []; let cursor = 0; const effects = []; let initialized = false;
  const requests = []; let requested = 0, expired = 0;
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    "react": {
      useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; },
      useEffect: callback => { if (!initialized) effects.push(callback); },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "./downloads.module.css": { default: {} },
    "./app-links": { downloadAppLinks, isAppleMobile },
  };
  const context = {
    exports: {}, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; },
    URL, AbortController, clearTimeout() {}, navigator: { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5 },
    window: { location: { origin: "https://novi.example" }, setTimeout: () => 1, clearTimeout() {} },
    fetch: async (url, init) => { requests.push([url, JSON.parse(init.body)]); return Response.json({ fileHref: "https://storage.tb-cdn.io/Original.mp4?signature=private", fileName: "Original.mp4" }); },
  };
  const source = readFileSync(new URL("../app/downloads/native-download-action.tsx", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, context);
  const props = { sourceHref: "/watch/5/0", onRequested: () => requested++, onExpired: () => expired++ };
  const render = () => { cursor = 0; const tree = context.exports.NativeDownloadAction(props); initialized = true; return tree; };
  render(); const cleanups = effects.map(effect => effect());
  await new Promise(resolve => setImmediate(resolve));
  const elements = [];
  function walk(value) { if (!value || typeof value !== "object") return; if (Array.isArray(value)) return value.forEach(walk); elements.push(value); walk(value.props?.children); }
  walk(render());
  assert.equal(requests.length, 1); assert.equal(requests[0][0], "/api/v1/downloads/direct");
  assert.equal(requests[0][1].href, "/watch/5/0");
  const download = elements.find(element => element.props?.children === "Download original");
  assert.equal(download.props.href, "x-safari-https://storage.tb-cdn.io/Original.mp4?signature=private");
  download.props.onClick(); assert.equal(requested, 1); assert.equal(expired, 0);
  const vlc = elements.find(element => element.props?.children === "Download in VLC");
  assert.equal(new URL(vlc.props.href).pathname, "/download");
  assert.equal(new URL(vlc.props.href).searchParams.get("url"), "https://storage.tb-cdn.io/Original.mp4?signature=private");
  vlc.props.onClick(); assert.equal(requested, 2);
  assert.equal(elements.some(element => ["Download copy in VLC", "Play in VLC"].includes(element.props?.children)), false);
  assert.ok(elements.some(element => element.props?.children === "Refresh download link"));
  cleanups.forEach(cleanup => cleanup?.());
});
