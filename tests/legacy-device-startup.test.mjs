import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { execFileSync } from "node:child_process";

test("root compatibility imports supply the built-ins missing from webOS 5", () => {
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    delete Array.prototype.flat;
    delete Array.prototype.flatMap;
    delete Array.prototype.at;
    delete Object.fromEntries;
    delete Object.hasOwn;
    delete Promise.allSettled;
    delete String.prototype.replaceAll;
    await import(${JSON.stringify(new URL("../app/browser-compat.ts", import.meta.url).href)});
    assert.deepEqual([1,2].flatMap(n => [n,n]), [1,1,2,2]);
    assert.deepEqual([[1],[2]].flat(), [1,2]);
    assert.equal([1,2].at(-1), 2);
    assert.deepEqual(Object.fromEntries([['a',1]]), {a:1});
    assert.equal(Object.hasOwn({a:1}, 'a'), true);
    assert.equal('a-a'.replaceAll('-', ''), 'aa');
    const results = await Promise.allSettled([Promise.resolve(1), Promise.reject('failed')]);
    assert.equal(results[0].status, 'fulfilled');
    assert.equal(results[1].status, 'rejected');
  `], { stdio: "pipe" });
});

async function load(file, context) {
  const source = await readFile(new URL(file, import.meta.url), "utf8");
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 } }).outputText, { exports, ...context });
  return exports;
}

test("early document bootstrap defines globalThis before framework modules execute", async () => {
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  const script = /__html: "([^"]+)"/.exec(layout)?.[1];
  assert.ok(script);
  const context = vm.createContext({});
  vm.runInContext("this.window = this; this.globalThis = undefined;", context);
  vm.runInContext(script, context);
  assert.equal(vm.runInContext("globalThis === window", context), true);
});

test("device identity works without randomUUID and preserves existing installation IDs", async () => {
  const entries = new Map(); let generated = 0;
  const crypto = { getRandomValues(bytes) { generated++; return bytes.fill(10); } };
  const localStorage = { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value) };
  const { clientDeviceId } = await load("../app/client-device-id.ts", { crypto, localStorage });
  const id = clientDeviceId();
  assert.equal(id, `device_${"0a".repeat(16)}`);
  assert.equal(clientDeviceId(), id); assert.equal(generated, 1);
  entries.set("novi-device-installation-id", `device_${"b".repeat(32)}`);
  assert.equal(clientDeviceId(), `device_${"b".repeat(32)}`); assert.equal(generated, 1);
});

test("blocked TV browser storage keeps a secure stable page identity", async () => {
  let generated = 0;
  const { clientDeviceId } = await load("../app/client-device-id.ts", {
    crypto: { getRandomValues(bytes) { generated++; return bytes.fill(255); } },
    localStorage: { getItem() { throw Error("Storage denied"); }, setItem() { throw Error("Storage denied"); } },
  });
  assert.equal(clientDeviceId(), `device_${"ff".repeat(16)}`);
  assert.equal(clientDeviceId(), `device_${"ff".repeat(16)}`); assert.equal(generated, 1);
});

test("device measurement failure cannot crash root initialization or online recovery", async () => {
  let effect, fetches = 0; const events = new Map();
  const { DeviceRegistration } = await load("../app/device-registration.tsx", {
    require: name => name === "react" ? { useEffect: callback => { effect = callback; } } : { measuredWebDevice() { throw Error("Unsupported browser API"); } },
    AbortController, fetch: async () => { fetches++; },
    window: { addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) },
  });
  DeviceRegistration(); const dispose = effect();
  await events.get("online")(); assert.equal(fetches, 0);
  dispose(); assert.equal(events.size, 0);
});
