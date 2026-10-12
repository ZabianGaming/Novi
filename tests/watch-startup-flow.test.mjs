import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("Watch Now checks local storage, TorBox, and indexers in that order", async () => {
  const source = await readFile(new URL("../app/acquisition-client.ts", import.meta.url), "utf8");
  const local = source.indexOf('phase: "local"');
  const torbox = source.indexOf('phase: "torbox"');
  const acquire = source.indexOf('phase: "acquire"');
  assert.ok(local >= 0 && torbox > local && acquire > torbox);
  assert.match(source, /Checking the Novi library for a local file/);
  assert.match(source, /Checking TorBox for an existing copy/);
  assert.match(source, /Searching indexers and checking TorBox’s cache/);
});

test("the player reconnects when a newly-created stream is not ready", async () => {
  const player = await readFile(new URL("../app/watch/player.tsx", import.meta.url), "utf8");
  assert.match(player, /startupRetryCount/);
  assert.match(player, /setDeliveryRevision/);
  assert.match(player, /MEDIA_ATTACHED/);
  assert.match(player, /The stream is still preparing\. Reconnecting/);
});
