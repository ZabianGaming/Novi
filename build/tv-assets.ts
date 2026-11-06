import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

// Importing CSS (even ?raw) into a route makes RSC wrap GET as a component.
// Bundle the canonical IPK files as data, without introducing CSS dependencies.
export function sharedTvAssets(): Plugin {
  const id = "virtual:novi-tv-assets", resolved = "\0" + id;
  return {
    name: "novi-shared-tv-assets",
    resolveId(source) { if (source === id) return resolved; },
    async load(source) {
      if (source !== resolved) return;
      const assets: Record<string, [string, string]> = {};
      for (const [name, type] of [["launcher.css", "text/css"], ["launcher.js", "text/javascript"], ["player.js", "text/javascript"], ["pairing.js", "text/javascript"], ["pairing.css", "text/css"]]) {
        const path = fileURLToPath(new URL("../installer/webos/standalone/" + name, import.meta.url));
        this.addWatchFile(path);
        assets[name] = [await readFile(path, "utf8"), type + "; charset=utf-8"];
      }
      const qrPath = fileURLToPath(new URL("../node_modules/qrcode-generator/dist/qrcode.js", import.meta.url));
      this.addWatchFile(qrPath);
      const licensePath = fileURLToPath(new URL("../installer/webos/standalone/THIRD-PARTY-NOTICES.txt", import.meta.url));
      this.addWatchFile(licensePath);
      const encoder = "/*\n" + await readFile(licensePath, "utf8") + "*/\n" + await readFile(qrPath, "utf8");
      assets["qr-generator.js"] = [encoder, "text/javascript; charset=utf-8"];
      return "export default " + JSON.stringify(assets) + ";";
    },
  };
}
