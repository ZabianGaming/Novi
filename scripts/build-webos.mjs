import { mkdir, rm, readFile, writeFile, copyFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

export const webosTargets = {
  standalone: { origin: "https://novi-cloud-preview.kellar-drew.workers.dev", id: "org.novi.tv.standalone", title: "Novi Standalone Preview" },
  "standalone-production": { origin: "https://novi.kellar-drew.workers.dev", id: "org.novi.tv", title: "Novi" },
  prototype: { origin: "https://novi-cloud-preview.kellar-drew.workers.dev", id: "org.novi.tv.prototype", title: "Novi TV Prototype" },
  preview: { origin: "https://novi-cloud-preview.kellar-drew.workers.dev", id: "org.novi.tv.preview", title: "Novi Preview" },
  production: { origin: "https://novi.kellar-drew.workers.dev", id: "org.novi.tv", title: "Novi" },
};
export async function buildWebos(target = "preview") {
  if (!Object.hasOwn(webosTargets, target)) throw new Error("Use preview, production, prototype, standalone or standalone-production; custom origins and credentials are not accepted.");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), config = webosTargets[target];
  const standalone = target === "standalone" || target === "standalone-production";
  const releaseChannel = target === "standalone-production" ? "production" : "preview";
  const source = resolve(root, "installer/webos"), output = resolve(root, "dist-webos", target), stage = resolve(output, "app");
  await mkdir(stage, { recursive: true });
  const appinfo = { ...JSON.parse(await readFile(resolve(source, "appinfo.json"), "utf8")), id: config.id, title: config.title };
  // Explicit file list: no local environment, TV keys or application secrets enter the IPK.
  const prototypeFiles = ["index.html", "launcher.css", "launcher.js"];
  for (const file of [...prototypeFiles, "icon.png", "largeIcon.png"]) {
    const directory = (standalone || target === "prototype") && prototypeFiles.includes(file) ? resolve(source, standalone ? "standalone" : target) : source;
    await copyFile(resolve(directory, file), resolve(stage, file));
  }
  if (standalone) {
    await rm(resolve(stage, "novi-logo.png"), { force: true });
    await copyFile(resolve(source, "standalone/player.js"), resolve(stage, "player.js"));
    for (const name of ["pairing.js", "pairing.css", "THIRD-PARTY-NOTICES.txt"]) await copyFile(resolve(source, "standalone", name), resolve(stage, name));
    const encoder = "/*\n" + await readFile(resolve(source, "standalone/THIRD-PARTY-NOTICES.txt"), "utf8") + "*/\n" + await readFile(resolve(root, "node_modules/qrcode-generator/dist/qrcode.js"), "utf8");
    await writeFile(resolve(stage, "qr-generator.js"), encoder);
    appinfo.version = "0.6.22";
    appinfo.appDescription = "Packaged Novi TV client for Cloudflare " + releaseChannel;
  }
  if (target === "prototype") {
    appinfo.version = "0.1.0";
    appinfo.appDescription = "Packaged Novi TV navigation prototype";
  }
  await writeFile(resolve(stage, "appinfo.json"), JSON.stringify(appinfo, null, 2) + "\n");
  await writeFile(resolve(stage, "config.js"), `window.NOVI_TV_CONFIG = ${JSON.stringify({ origin: config.origin, ...(standalone ? { version: appinfo.version, releaseChannel } : {}) })};\n`);
  const files = (await readdir(stage)).sort();
  const allowedFiles = ["appinfo.json", "config.js", "icon.png", "index.html", "largeIcon.png", "launcher.css", "launcher.js", ...(standalone ? ["player.js", "pairing.js", "pairing.css", "qr-generator.js", "THIRD-PARTY-NOTICES.txt"] : [])].sort();
  if (JSON.stringify(files) !== JSON.stringify(allowedFiles)) throw new Error("Unexpected files in the package staging folder; use a clean dist-webos output folder.");
  const cli = resolve(root, "node_modules/@webos-tools/cli/bin/ares-package.js");
  const packaged = spawnSync(process.execPath, [cli, stage, "--no-minify", "--outdir", output], { cwd: root, stdio: "inherit" });
  if (packaged.error) throw packaged.error;
  if (packaged.status !== 0) throw new Error(`LG packaging failed (${packaged.status}).`);
  const filename = `${config.id}_${appinfo.version}_all.ipk`, path = resolve(output, filename);
  const sha256 = createHash("sha256").update(await readFile(path)).digest("hex");
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  const dirty = spawnSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: root, encoding: "utf8" });
  const sourceDirty = dirty.status !== 0 || dirty.stdout.split(/\r?\n/).some(line => line && line !== "?? .vite/");
  const receipt = { target, origin: config.origin, appId: config.id, version: appinfo.version, filename, sha256, sourceRevision: git.status === 0 ? git.stdout.trim() : null, sourceDirty, files };
  await writeFile(resolve(output, "build-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(`IPK: ${path}\nSHA-256: ${sha256}`);
  return { path, receipt };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 3) throw new Error("Usage: npm run build:webos -- [preview|production|prototype|standalone|standalone-production]");
  await buildWebos(process.argv[2]);
}
