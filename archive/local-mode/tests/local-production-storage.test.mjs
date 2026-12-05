import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the local production server installs persistent database bindings", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const launcher = await readFile(new URL("../scripts/start-web.mjs", import.meta.url), "utf8");

  assert.match(packageJson.scripts["start:web"], /scripts\/start-web\.mjs start/);
  assert.match(launcher, /createLocalD1/);
  assert.match(launcher, /\.novi/);
  assert.match(launcher, /__NOVI_RUNTIME_BINDINGS__/);
});
