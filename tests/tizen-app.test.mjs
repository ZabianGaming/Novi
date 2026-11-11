import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { buildTizen, tizenTargets, tizenPackageFiles } from "../scripts/build-tizen.mjs";

const adapter = await readFile(new URL("../installer/tizen/tizen.js", import.meta.url), "utf8");

function runAdapter() {
  const listeners = [], timers = [], calls = { exit: 0, keys: [] };
  const tizen = {
    tvinputdevice: { registerKeyBatch: keys => calls.keys.push(...keys) },
    application: { getCurrentApplication: () => ({ exit: () => calls.exit++ }) },
  };
  const window = { tizen, addEventListener: (type, listener) => listeners.push({ type, listener }) };
  vm.runInNewContext(adapter, { window, setTimeout: callback => timers.push(callback) });
  function press(keyCode, defaultPrevented = false) {
    for (const { type, listener } of listeners) if (type === "keydown") listener({ keyCode, defaultPrevented });
    timers.splice(0).forEach(callback => callback());
  }
  return { calls, press };
}

test("Tizen adapter registers remote media keys", () => {
  const { calls } = runAdapter();
  assert.deepEqual(calls.keys, ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaStop", "MediaFastForward", "MediaRewind"]);
});

test("Tizen Back exits only when the client did not consume it", () => {
  const { calls, press } = runAdapter();
  press(10009, true);
  assert.equal(calls.exit, 0, "a dialog, player or view handled Back");
  press(38);
  assert.equal(calls.exit, 0);
  press(10009);
  assert.equal(calls.exit, 1, "unhandled Back at the root exits the app");
});

test("Tizen adapter is inert outside a Tizen runtime", () => {
  assert.doesNotThrow(() => vm.runInNewContext(adapter, { window: {}, setTimeout }));
});

test("shared TV client accepts Samsung Back and Play/Pause keys", async () => {
  for (const file of ["launcher.js", "player.js"]) {
    const source = await readFile(new URL(`../installer/webos/standalone/${file}`, import.meta.url), "utf8");
    assert.match(source, /function isBack\(code\) \{ return code === 461 \|\| code === 10009 \|\| code === 27; \}/);
    assert.equal(source.match(/code === 461/g).length, 1, `${file} checks Back only through isBack`);
  }
  const player = await readFile(new URL("../installer/webos/standalone/player.js", import.meta.url), "utf8");
  assert.match(player, /code === 10252/);
});

test("Tizen package stages only allowlisted shared client files", async () => {
  for (const target of Object.keys(tizenTargets)) {
    const { stage, receipt } = await buildTizen(target, { sign: false });
    const config = tizenTargets[target];
    assert.deepEqual(receipt.files, tizenPackageFiles);
    assert.match(config.packageId, /^[A-Za-z0-9]{10}$/);
    const xml = await readFile(`${stage}/config.xml`, "utf8");
    assert.doesNotMatch(xml, /\{\{/);
    assert.match(xml, new RegExp(`<tizen:application id="${config.packageId}\\.${config.name}" package="${config.packageId}"`));
    assert.match(xml, /<tizen:privilege name="http:\/\/tizen.org\/privilege\/tv.inputdevice"\/>/);
    const runtime = {};
    vm.runInNewContext(await readFile(`${stage}/config.js`, "utf8"), { window: runtime });
    assert.deepEqual(JSON.parse(JSON.stringify(runtime.NOVI_TV_CONFIG)), { origin: config.origin, version: receipt.version, releaseChannel: config.releaseChannel, platform: "tizen" });
    const html = await readFile(`${stage}/index.html`, "utf8");
    assert.ok(html.indexOf('src="tizen.js"') < html.indexOf('src="launcher.js"'), "adapter loads before the client");
    assert.match(html, new RegExp(`<title>${config.title}</title>`));
  }
});

test("Tizen settings keep hidden update controls out of remote navigation", async () => {
  // Hidden buttons cannot take focus; leaving them in a row strands Down before Sign out.
  const launcher = await readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8");
  assert.match(launcher, /if \(!hosted && !tizen\) \{\s*setRow\(3, \[autoUpdateCheck\]\);\s*setRow\(4, \[updateButton\]\);/);
  assert.match(launcher, /if \(tizen\) \{\s*\/\/[^\n]*\n\s*autoUpdateCheck\.hidden = updateButton\.hidden = true;/);
});
