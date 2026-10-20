import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";

export function formatPreferenceFixture() {
  const slots = [], effects = [], requests = [];
  let cursor = 0, initialized = false, failSave = false, serverValue = true;
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    react: {
      useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; },
      useEffect: callback => { if (!initialized) effects.push(callback); },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: Symbol.for("react.fragment") },
    "./settings.module.css": { default: new Proxy({}, { get: (_target, name) => name }) },
  };
  const context = {
    exports: {}, AbortController, require: name => dependencies[name],
    fetch: async (url, init) => {
      requests.push([url, init]);
      if (init.method === "PATCH") {
        if (failSave) return Response.json({ detail: "failure" }, { status: 503 });
        serverValue = JSON.parse(init.body).preferConservativeFormats;
      }
      return Response.json({ settings: { preferConservativeFormats: serverValue } });
    },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/conservative-format-settings.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  function render() { cursor = 0; const tree = context.exports.ConservativeFormatSettings(); initialized = true; return tree; }
  const find = predicate => {
    const elements = [];
    function walk(value) { if (!value || typeof value !== "object") return; if (Array.isArray(value)) return value.forEach(walk); elements.push(value); walk(value.props?.children); }
    walk(render()); return elements.find(predicate);
  };
  return { render, find, requests, effects, failSave: value => { failSave = value; } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
test("format toggle loads safely, exposes unsaved/discard state and preserves changes on save failure", async () => {
  const f = formatPreferenceFixture();
  const toggle = () => f.find(element => element.props?.role === "switch");
  const button = label => f.find(element => element.type === "button" && element.props?.children === label);
  assert.equal(toggle().props.disabled, true);
  const cleanup = f.effects[0](); await flush();
  assert.equal(toggle().props.checked, true); assert.equal(toggle().props.disabled, false);
  toggle().props.onChange({ target: { checked: false } });
  assert.equal(button("Save format preference").props.disabled, false);
  button("Discard").props.onClick(); assert.equal(toggle().props.checked, true);
  toggle().props.onChange({ target: { checked: false } });
  f.failSave(true); button("Save format preference").props.onClick(); await flush();
  assert.equal(toggle().props.checked, false); assert.ok(button("Discard"));
  assert.match(f.find(element => element.props?.role === "status").props.children, /still unsaved/);
  f.failSave(false); button("Save format preference").props.onClick(); await flush();
  assert.equal(toggle().props.checked, false); assert.equal(button("Save format preference").props.disabled, true);
  assert.equal(button("Discard"), undefined);
  assert.deepEqual(JSON.parse(f.requests.at(-1)[1].body), { preferConservativeFormats: false });
  cleanup();
});
