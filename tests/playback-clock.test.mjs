import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Issue #35: every player overlay shows long media as H:MM:SS, never MMM:SS.
async function extract(path, name) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const match = source.match(new RegExp(`function ${name}\\(seconds\\) \\{[\\s\\S]*?\\r?\\n\\s*\\}\\r?\\n`));
  assert.ok(match, `${name}() not found in ${path}`);
  return vm.runInNewContext(`(${match[0]})`);
}

for (const [path, name] of [["../installer/webos/standalone/player.js", "time"], ["../public/offline-player.js", "clock"]]) {
  test(`${path} formats hours as H:MM:SS`, async () => {
    const format = await extract(path, name);
    assert.equal(format(0), "0:00");
    assert.equal(format(NaN), "0:00");
    assert.equal(format(65.9), "1:05");
    assert.equal(format(3599), "59:59");
    assert.equal(format(10800), "3:00:00");
    assert.equal(format(7325), "2:02:05");
  });
}
