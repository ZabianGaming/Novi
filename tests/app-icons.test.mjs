import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import sharp from "sharp";

// Home Screen icons: iOS needs an opaque square PNG; SVG is ignored.
test("home screen icons are opaque squares and are linked and public", async () => {
  for (const [file, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
    const meta = await sharp(new URL(`../public/${file}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).metadata();
    assert.equal(meta.width, size); assert.equal(meta.height, size); assert.equal(meta.hasAlpha, false);
  }
  const manifest = JSON.parse(await readFile(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
  assert.equal(manifest.display, "browser");
  assert.deepEqual(manifest.icons.map(icon => icon.src), ["/icon-192.png", "/icon-512.png"]);
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /icons: \{ apple: "\/apple-touch-icon\.png" \}/);
  assert.match(layout, /manifest: "\/manifest\.webmanifest"/);
  const proxy = await readFile(new URL("../proxy.ts", import.meta.url), "utf8");
  for (const file of ["apple-touch-icon.png", "icon-192.png", "icon-512.png", "manifest.webmanifest"]) assert.ok(proxy.includes(`|${file}|`), file);
});
