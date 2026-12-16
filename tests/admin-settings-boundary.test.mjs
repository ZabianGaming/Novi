import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("settings page redirects non-admin users to their account", async () => {
  const page = await readFile(new URL("../app/settings/page.tsx", import.meta.url), "utf8");
  assert.match(page, /if \(!isAdmin\(user\)\) redirect\("\/account"\)/);
});

test("indexer and TorBox configuration endpoints require an administrator", async () => {
  for (const relative of ["../app/api/v1/indexers/configurations/route.ts", "../app/api/v1/acquisition/torbox/downloads/route.ts"]) {
    const route = await readFile(new URL(relative, import.meta.url), "utf8");
    assert.match(route, /isAdmin\(await getNoviUser\(\)\)/);
    assert.match(route, /admin_required/);
  }
});


test("only the server owner can show saved credentials (eye button)", async () => {
  const route = await readFile(new URL("../app/api/v1/settings/runtime/reveal/route.ts", import.meta.url), "utf8");
  assert.match(route, /\(await getNoviUser\(\)\)\?\.role !== "owner"\) return problem\(403, "owner_required"/);
  const settings = await readFile(new URL("../app/settings/runtime-settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /reveal=\{savedSecret && owner \?/);
  // A shown saved value is not resubmitted as a new credential.
  assert.match(settings, /field\.dataset\.revealedSaved !== undefined \? ""/);
  const page = await readFile(new URL("../app/settings/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<RuntimeSettings owner=\{user\?\.role === "owner"\} \/>/);
});

test("secret fields toggle between hidden and plain, selectable text", async () => {
  const input = await readFile(new URL("../app/settings/secret-input.tsx", import.meta.url), "utf8");
  assert.match(input, /type=\{shown \? "text" : "password"\}/);
  assert.match(input, /aria-pressed=\{shown\}/);
  const indexers = await readFile(new URL("../app/settings/indexer-settings.tsx", import.meta.url), "utf8");
  assert.match(indexers, /<SecretInput id="indexer-api-key" name="apiKey"/);
  assert.doesNotMatch(await readFile(new URL("../app/settings/runtime-settings.tsx", import.meta.url), "utf8"), /type=\{setting\.secret \? "password"/);
});
