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

test("local file deletion remains protected by the shared admin predicate", async () => {
  const route = await readFile(new URL("../app/api/v1/library/assets/[assetId]/route.ts", import.meta.url), "utf8");
  assert.match(route, /if \(!isAdmin\(user\)\)/);
});
