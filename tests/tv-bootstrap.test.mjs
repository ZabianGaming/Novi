import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { tvDisplayBootstrap } from "../app/tv/bootstrap.ts";
import { displayMode, displayModeKey, isTvBrowser } from "../app/tv/navigation.ts";

test("pre-paint TV detection agrees with hydrated detection and saved overrides", () => {
  for (const userAgent of ["Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/68.0", "Tizen", "NetCast", "Windows Chrome", "iPhone"])
    for (const mode of [null, "auto", "tv", "standard", "corrupt", ""])
      for (const blocked of [false, true]) {
        const attributes = {};
        vm.runInNewContext(tvDisplayBootstrap, {
          navigator: { userAgent },
          localStorage: { getItem(key) { assert.equal(key, displayModeKey); if (blocked) throw new Error("Storage denied"); return mode; } },
          document: { documentElement: { setAttribute(key, value) { attributes[key] = value; } } },
        });
        assert.equal(attributes["data-novi-tv"], String(isTvBrowser(userAgent, displayMode(blocked ? null : mode))));
      }
});

test("bootstrap needs no modern JavaScript syntax or delayed app rendering", async () => {
  const diagnostics = [];
  const source = ts.createSourceFile("bootstrap.js", tvDisplayBootstrap, ts.ScriptTarget.ES5, true, ts.ScriptKind.JS);
  diagnostics.push(...source.parseDiagnostics);
  assert.deepEqual(diagnostics, []);
  assert.equal(ts.transpile(tvDisplayBootstrap, { target: ts.ScriptTarget.ES5 }).replace(/\s/g, ""), tvDisplayBootstrap.replace(/\s/g, ""));
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.ok(layout.indexOf("__html: tvDisplayBootstrap") < layout.indexOf("<body"));
  assert.match(layout, /<html lang="en" suppressHydrationWarning>/);
});

test("TV browsers enter the shared TV app from the homepage and respect Standard mode", () => {
  for (const mode of ['auto', 'tv', 'standard']) for (const userAgent of ['Web0S', 'Chrome']) {
    let destination;
    vm.runInNewContext(tvDisplayBootstrap, {
      navigator: { userAgent }, localStorage: { getItem: () => mode },
      document: { documentElement: { setAttribute() {} } },
      location: { pathname: '/', replace: path => { destination = path; } },
    });
    assert.equal(destination, isTvBrowser(userAgent, mode) ? '/tv' : undefined);
  }
});

test("phone connection page is not treated as a TV interface", () => {
  const attributes = {};
  vm.runInNewContext(tvDisplayBootstrap, {
    navigator: { userAgent: 'iPhone' }, localStorage: { getItem: () => 'auto' }, location: { pathname: '/tv/connect' },
    document: { documentElement: { setAttribute: (key, value) => { attributes[key] = value; } } },
  });
  assert.equal(attributes['data-novi-tv-interface'], 'false');
  assert.equal(attributes['data-novi-tv'], 'false');
});
