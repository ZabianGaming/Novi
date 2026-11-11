import { mkdir, rm, readFile, writeFile, copyFile, readdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";

// Samsung Tizen packages of the shared standalone TV client (installer/webos/standalone).
// Tizen package IDs are exactly 10 alphanumerics; app IDs are "<package>.<name>".
export const tizenVersion = "0.1.0";
export const tizenTargets = {
  standalone: { origin: "https://novi-cloud-preview.kellar-drew.workers.dev", packageId: "NoviTVPrev", name: "NoviPreview", title: "Novi Preview", releaseChannel: "preview" },
  "standalone-production": { origin: "https://novi.stream", packageId: "NoviTVProd", name: "Novi", title: "Novi", releaseChannel: "production" },
};
const sharedFiles = ["launcher.css", "launcher.js", "player.js", "pairing.js", "pairing.css", "THIRD-PARTY-NOTICES.txt"];
export const tizenPackageFiles = ["config.js", "config.xml", "icon.png", "index.html", "qr-generator.js", "tizen.js", ...sharedFiles].sort();

function escapeXml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Locates the Tizen Studio CLI: PATH, TIZEN_STUDIO, then the default install folders. */
export function findTizenCli() {
  const bin = process.platform === "win32" ? "tizen.bat" : "tizen";
  const roots = [process.env.TIZEN_STUDIO, "C:\\tizen-studio", join(homedir(), "tizen-studio")].filter(Boolean);
  for (const root of roots) {
    const candidate = join(root, "tools", "ide", "bin", bin);
    if (existsSync(candidate)) return candidate;
  }
  const lookup = spawnSync(process.platform === "win32" ? "where" : "which", ["tizen"], { encoding: "utf8" });
  return lookup.status === 0 ? lookup.stdout.split(/\r?\n/)[0].trim() || null : null;
}

function runTizen(cli, args, options = {}) {
  // tizen.bat must run through the shell on Windows; arguments here are fixed or validated.
  const command = [cli, ...args].map(arg => /[\s"]/.test(arg) ? `"${arg}"` : arg).join(" ");
  return spawnSync(command, { shell: true, encoding: "utf8", ...options });
}

function activeProfile(cli) {
  const listed = runTizen(cli, ["security-profiles", "list"]);
  const match = /^(\S+)\s+O\s*$/m.exec(listed.stdout || "");
  return match ? match[1] : null;
}

export async function buildTizen(target = "standalone-production", { sign = true, profile = process.env.NOVI_TIZEN_PROFILE } = {}) {
  if (!Object.hasOwn(tizenTargets, target)) throw new Error("Use standalone or standalone-production; custom origins and credentials are not accepted.");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), config = tizenTargets[target];
  const shared = resolve(root, "installer/webos/standalone"), source = resolve(root, "installer/tizen");
  const output = resolve(root, "dist-tizen", target), stage = resolve(output, "app");
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });

  // Explicit file list: no local environment, certificates or application secrets enter the package.
  for (const file of sharedFiles) await copyFile(resolve(shared, file), resolve(stage, file));
  for (const file of ["tizen.js", "icon.png"]) await copyFile(resolve(source, file), resolve(stage, file));
  const encoder = "/*\n" + await readFile(resolve(shared, "THIRD-PARTY-NOTICES.txt"), "utf8") + "*/\n" + await readFile(resolve(root, "node_modules/qrcode-generator/dist/qrcode.js"), "utf8");
  await writeFile(resolve(stage, "qr-generator.js"), encoder);

  let html = await readFile(resolve(shared, "index.html"), "utf8");
  const configTag = '<script src="config.js"></script>';
  if (!html.includes(configTag) || !/<title>[^<]*<\/title>/.test(html)) throw new Error("Shared index.html no longer has the expected config script or title.");
  html = html.replace(configTag, configTag + '<script src="tizen.js"></script>').replace(/<title>[^<]*<\/title>/, `<title>${escapeXml(config.title)}</title>`);
  await writeFile(resolve(stage, "index.html"), html);

  const values = {
    WIDGET_ID: `https://novi.stream/tizen/${config.packageId}`, VERSION: tizenVersion,
    APP_ID: `${config.packageId}.${config.name}`, PACKAGE_ID: config.packageId,
    TITLE: config.title, DESCRIPTION: `Packaged Novi TV client for Samsung TVs (Cloudflare ${config.releaseChannel})`,
  };
  const xml = (await readFile(resolve(source, "config.xml"), "utf8")).replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error(`Unknown config.xml placeholder ${key}.`);
    return escapeXml(values[key]);
  });
  await writeFile(resolve(stage, "config.xml"), xml);
  await writeFile(resolve(stage, "config.js"), `window.NOVI_TV_CONFIG = ${JSON.stringify({ origin: config.origin, version: tizenVersion, releaseChannel: config.releaseChannel, platform: "tizen" })};\n`);

  const files = (await readdir(stage)).sort();
  if (JSON.stringify(files) !== JSON.stringify(tizenPackageFiles)) throw new Error("Unexpected files in the package staging folder; use a clean dist-tizen output folder.");
  const receipt = { target, origin: config.origin, appId: values.APP_ID, version: tizenVersion, files };
  if (!sign) return { stage, receipt };

  const cli = findTizenCli();
  if (!cli) throw new Error("Tizen Studio CLI not found. Install Tizen Studio (with the TV extension) or set TIZEN_STUDIO.");
  profile ||= activeProfile(cli);
  if (!profile || !/^[\w.-]+$/.test(profile)) throw new Error("No Samsung signing profile. Create one in Tizen Studio's Certificate Manager or set NOVI_TIZEN_PROFILE.");
  for (const name of await readdir(output)) if (name.endsWith(".wgt")) await rm(resolve(output, name));
  console.log(`Signing with Tizen security profile "${profile}".`);
  const packaged = runTizen(cli, ["package", "-t", "wgt", "-s", profile, "-o", output, "--", stage], { stdio: "inherit" });
  if (packaged.error) throw packaged.error;
  const built = (await readdir(output)).filter(name => name.endsWith(".wgt"));
  if (packaged.status !== 0 || built.length !== 1) throw new Error(`Tizen packaging failed (${packaged.status}).`);
  // The CLI also writes signature files into the stage; they belong only inside the .wgt.
  for (const name of await readdir(stage)) if (!tizenPackageFiles.includes(name)) await rm(resolve(stage, name), { recursive: true, force: true });

  const filename = `${config.packageId}_${tizenVersion}.wgt`, path = resolve(output, filename);
  if (built[0] !== filename) await rename(resolve(output, built[0]), path);
  const sha256 = createHash("sha256").update(await readFile(path)).digest("hex");
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  const dirty = spawnSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: root, encoding: "utf8" });
  Object.assign(receipt, { filename, sha256, signingProfile: profile, sourceRevision: git.status === 0 ? git.stdout.trim() : null, sourceDirty: dirty.status !== 0 || dirty.stdout.trim() !== "" });
  await writeFile(resolve(output, "build-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(`WGT: ${path}\nSHA-256: ${sha256}`);
  return { path, receipt };
}

/** Installs a built package on a connected TV (`sdb devices`) and launches it. */
export function installTizen(path, appId, device = process.env.NOVI_TIZEN_DEVICE) {
  const cli = findTizenCli();
  if (!cli) throw new Error("Tizen Studio CLI not found.");
  const sdb = resolve(dirname(cli), "..", "..", process.platform === "win32" ? "sdb.exe" : "sdb");
  if (!device) {
    const listed = spawnSync(sdb, ["devices"], { encoding: "utf8" });
    const connected = (listed.stdout || "").split(/\r?\n/).slice(1).map(line => line.split(/\s+/)).filter(([serial, state]) => serial && state === "device");
    if (connected.length !== 1) throw new Error(`Connect exactly one TV with "sdb connect <tv-ip>" or set NOVI_TIZEN_DEVICE (found ${connected.length}).`);
    device = connected[0][0];
  }
  if (!/^[\w.:-]+$/.test(device)) throw new Error("Invalid device serial.");
  for (const args of [["install", "-n", path, "-s", device], ["run", "-p", appId, "-s", device]]) {
    const result = runTizen(cli, args, { stdio: "inherit" });
    if (result.status !== 0) throw new Error(`tizen ${args[0]} failed (${result.status}).`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), install = args.includes("--install");
  const positional = args.filter(arg => arg !== "--install");
  if (positional.length > 1) throw new Error("Usage: npm run build:tizen -- [standalone-production|standalone] [--install]");
  const { path, receipt } = await buildTizen(positional[0]);
  if (install) installTizen(path, receipt.appId);
}
