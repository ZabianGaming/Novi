// Renders the home-screen icons from the square Novi mark in app/icon.svg.
// iOS needs an opaque, square PNG (it rounds the corners itself), so the
// background tile is drawn full bleed. Run: node scripts/generate-app-icons.mjs
import { readFile } from "node:fs/promises";
import sharp from "sharp";

const source = await readFile(new URL("../app/icon.svg", import.meta.url), "utf8");
const square = source.replace(/<rect width="48" height="48" rx="10"/, '<rect width="48" height="48"');
if (square === source) throw new Error("app/icon.svg background tile not found");

for (const [file, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  await sharp(Buffer.from(square), { density: Math.ceil(72 * size / 48) })
    .resize(size, size).flatten({ background: "#040512" }).png()
    .toFile(new URL(`../public/${file}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  console.log(`public/${file} (${size}x${size})`);
}
