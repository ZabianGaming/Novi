import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { buildDesktopUi } from "../Curator/desktop-ui.mjs";

// Bundled like the desktop app bundles the curation script.
const root = fileURLToPath(new URL("../", import.meta.url));
const bundleDirectory = await mkdtemp(join(tmpdir(), "novi-curation-server-"));
await writeFile(join(bundleDirectory, "entry.mjs"), [
  `export { startCurationServer, TOKEN_HEADER } from ${JSON.stringify(join(root, "Curator/torrent-curation-server.mjs"))};`,
  `export { resolveIndexerConfigurations, resolveNativeIndexers } from ${JSON.stringify(join(root, "modules/indexers/store.ts"))};`,
  `export { providerSearchCache } from ${JSON.stringify(join(root, "modules/indexers/search-cache-store.ts"))};`,
].join("\n"));
await build({ absWorkingDir: root, entryPoints: [join(bundleDirectory, "entry.mjs")], outfile: join(bundleDirectory, "bundle.mjs"), bundle: true,
  platform: "node", format: "esm", target: "node22", logLevel: "error",
  banner: { js: "import { createRequire as createBundleRequire } from \"node:module\"; const require = createBundleRequire(import.meta.url);" } });
const { startCurationServer, TOKEN_HEADER, resolveIndexerConfigurations, resolveNativeIndexers, providerSearchCache }
  = await import(pathToFileURL(join(bundleDirectory, "bundle.mjs")).href);
test.after(() => rm(bundleDirectory, { recursive: true, force: true }));

const token = "a".repeat(64);

test("the local Saved versions service requires its token and only serves Saved versions routes", async () => {
  const { server, port } = await startCurationServer({ token, log: () => {} });
  const call = (path, init = {}, key = token) => fetch(`http://127.0.0.1:${port}${path}`,
    { ...init, headers: { ...init.headers, ...(key ? { [TOKEN_HEADER]: key } : {}) } });
  try {
    assert.equal((await call("/api/v1/admin/saved-versions?mode=all", {}, null)).status, 401);
    assert.equal((await call("/api/v1/admin/saved-versions?mode=all", {}, "b".repeat(64))).status, 401);
    const missing = await call("/api/v1/settings");
    assert.equal(missing.status, 404);
    assert.match((await missing.json()).detail, /only handles Saved versions/);
    assert.equal((await call("/api/v1/admin/saved-versions", { method: "PUT" })).status, 405);
    assert.equal((await call("/api/v1/metadata/tvdb/search?query=a")).status, 400);
    const large = await call("/api/v1/admin/saved-versions", { method: "POST", body: "x".repeat(300 * 1024) });
    assert.equal(large.status, 413);
  } finally { server.close(); }
});

test("local indexer search ignores hosted indexer settings and the shared search cooldowns", async () => {
  const saved = { ...process.env };
  try {
    delete process.env.SUPABASE_URL;
    const memory = providerSearchCache();
    Object.assign(process.env, {
      SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "test-secret", NOVI_SERVER_ID: "local-test",
      NOVI_LOCAL_INDEXER_SEARCH: "1", NOVI_INDEXERS_JSON: "[]",
    });
    assert.equal(providerSearchCache(), memory);
    const native = await resolveNativeIndexers();
    assert.ok(native.length > 0);
    assert.ok(!native.some(provider => provider.id === "audiobookbay"));
    assert.deepEqual(await resolveIndexerConfigurations(), []);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("the desktop page bundles Novi's Saved versions components with a same-origin policy", async () => {
  const outdir = await mkdtemp(join(tmpdir(), "novi-desktop-ui-"));
  try {
    const page = await buildDesktopUi(root, outdir);
    assert.match(page, /connect-src 'self'/);
    assert.match(page, /img-src https: data:/);
    assert.ok(page.includes("/api/v1/admin/saved-versions"));
    assert.ok(page.includes("/api/v1/admin/curated-links"));
    assert.ok(!page.includes("clamp(20px,6vw,110px)"), "Novi's settings page layout stays out of the desktop panel");
  } finally { await rm(outdir, { recursive: true, force: true }); }
});
