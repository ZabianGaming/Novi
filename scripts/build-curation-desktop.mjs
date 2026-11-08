import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Build this Windows x64 executable with a Windows x64 Node runtime.");
const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(root, "outputs", "curation-desktop");
const cargoTarget = resolve(root, ".novi", "curation-desktop-build");
const bundle = resolve(cargoTarget, "curate-torrents.mjs");
const compressedNode = resolve(cargoTarget, "node.exe.gz");
const desktopUi = resolve(cargoTarget, "desktop.html");
await mkdir(output, { recursive: true });
await mkdir(cargoTarget, { recursive: true });
await build({
  absWorkingDir: root, entryPoints: ["scripts/curate-torrents.mjs"], outfile: bundle,
  bundle: true, platform: "node", format: "esm", target: "node22", legalComments: "inline",
  banner: { js: 'import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);' },
});
const ui = await build({
  absWorkingDir: root, entryPoints: ["tools/curation-desktop/frontend/app.tsx"], bundle: true, write: false,
  platform: "browser", format: "iife", target: "edge110", jsx: "automatic", minify: true, legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
});
const styles = await readFile(resolve(root, "tools/curation-desktop/frontend/theme.css"), "utf8");
await writeFile(desktopUi, '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
  + '<title>Novi Curation</title><style>' + styles + '</style></head><body><div id="root"></div><script>'
  + ui.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") + '</script></body></html>');
await pipeline(createReadStream(process.execPath), createGzip({ level: 9 }), createWriteStream(compressedNode));
const env = { ...process.env, CARGO_TARGET_DIR: cargoTarget, NOVI_EMBEDDED_NODE: compressedNode,
  NOVI_EMBEDDED_SCANNER: bundle, NOVI_EMBEDDED_DESKTOP_UI: desktopUi };
function run(command, args, environment = env) {
  const result = spawnSync(command, args, { cwd: root, env: environment, stdio: "inherit" });
  if (result.error || result.status !== 0) throw result.error ?? new Error(command + " exited with status " + result.status);
}
run(process.execPath, [bundle, "--help"]);
run("cargo", ["test", "--offline", "--locked", "--manifest-path", "tools/curation-desktop/Cargo.toml"]);
run("cargo", ["build", "--offline", "--locked", "--release", "--manifest-path", "tools/curation-desktop/Cargo.toml"]);
const executableName = process.env.NOVI_CURATION_EXE_NAME || "Novi Curation.exe";
if (basename(executableName) !== executableName || !/^[\w .-]+\.exe$/i.test(executableName)) throw new Error("Use a simple .exe filename.");
const executable = resolve(output, executableName);
await copyFile(resolve(cargoTarget, "release", "novi-curation.exe"), executable);
run(executable, ["--self-test"], { ...env, LOCALAPPDATA: cargoTarget });
console.log(executable);
