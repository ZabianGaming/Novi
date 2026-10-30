import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { browserPlaybackCodecs, smoothPlaybackCodecs } from "../app/watch/codec-capabilities.ts";
import { avoidJitteryCodec, experiencedPlaybackCodecs } from "../app/watch/codec-experience.ts";

test("raw registration and playback registration preserve Windows codec policy and learned exclusions", async () => {
  const values = new Map([["novi-device-installation-id", "device_" + "a".repeat(32)]]);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  avoidJitteryCodec("av1", storage);
  const identity = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/client-device-id.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: identity, localStorage: storage });
  const exports = {}, checks = [];
  const source = ts.transpileModule(readFileSync(new URL("../app/client-device.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, {
    exports,
    require: name => {
      if (name === "./client-device-id") return identity;
      if (name === "./watch/codec-capabilities") return { browserPlaybackCodecs, smoothPlaybackCodecs };
      if (name === "./watch/codec-experience") return { experiencedPlaybackCodecs: codecs => experiencedPlaybackCodecs(codecs, storage) };
      throw Error("Unexpected import: " + name);
    },
    localStorage: storage, screen: { width: 1920, height: 1080 }, devicePixelRatio: 1,
    document: { createElement: () => ({ canPlayType: () => "probably" }) }, matchMedia: () => ({ matches: false }),
    navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0 Safari/537.36", mediaCapabilities: { decodingInfo: async config => { checks.push(config); return { supported: true, smooth: true, powerEfficient: true }; } } },
  });
  for (const device of [exports.measuredWebDevice(), await exports.measuredWebDeviceForPlayback()]) {
    assert.equal(device.profile.profileVersion, 4);
    assert.deepEqual(Array.from(device.profile.directPlayProfiles[0].videoCodecs), ["h264", "vp9"]);
  }
  assert.equal(checks.length, 0, "optimistic estimates cannot restore policy/experience exclusions");
});
