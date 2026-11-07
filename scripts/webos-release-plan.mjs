import { webosTargets } from "./build-webos.mjs";

export function parseWebosReleaseArgs(args) {
  let mode, target = "standalone", hasTarget = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (["--dry-run", "--publish"].includes(arg) && !mode) mode = arg;
    else if (arg === "--target" && !hasTarget && args[index + 1]) { target = args[++index]; hasTarget = true; }
    else throw new Error("Usage: npm run release:webos -- --dry-run|--publish [--target standalone|standalone-production]");
  }
  if (!mode || !["standalone", "standalone-production"].includes(target)) throw new Error("Choose a release mode and a standalone target.");
  return { mode, target };
}

export function webosReleasePlan({ target = "standalone", mode, branch, version }) {
  if (!["standalone", "standalone-production"].includes(target) || !["--dry-run", "--publish"].includes(mode)) {
    throw new Error("Choose --dry-run or --publish and --target standalone|standalone-production.");
  }
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) throw new Error("Invalid webOS version.");
  const production = target === "standalone-production";
  if (production && mode === "--publish" && branch !== "main") throw new Error("Publish production IPKs from main after acceptance. Feature branches may build/dry-run only.");
  return { ...webosTargets[target], channel: production ? "production" : "preview",
    tag: `webos-${production ? "production-" : ""}v${version}`, prerelease: !production };
}
