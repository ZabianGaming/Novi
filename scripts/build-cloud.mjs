import { spawnSync } from "node:child_process";
import { cp, readdir, readFile, rm } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { parseEnv } from "node:util";
import { verifyCloudArtifact } from "./cloud-artifact.mjs";

const target = process.argv[2] ?? "preview";
if (!["preview", "production"].includes(target) || process.argv.length > 3) throw new Error("Usage: node scripts/build-cloud.mjs [preview|production]");
if (process.env.CLOUDFLARE_ENV) throw new Error("Unset CLOUDFLARE_ENV; this command selects its cloud target explicitly.");
for (const directory of ["cloud", "cloud/build-environment"]) {
  if ((await readdir(directory)).some(name => /^\.(?:env|dev\.vars)(?:\.|$)/.test(name))) throw new Error("Cloud build directories must contain no local environment files.");
}
const sensitive = /(?:API_KEY|TOKEN|SECRET(?:_KEY)?|SERVICE_ROLE_KEY|ENCRYPTION_KEY|SUBSCRIBER_PIN|ACCESS_CODE|PASSWORD)$/;
const values = Object.entries(process.env).filter(([key]) => sensitive.test(key)).map(([, value]) => value);
for (const file of (await readdir(".")).filter(name => /^\.env(?:\.|$)/.test(name) && name !== ".env.example")) {
  const entries = parseEnv(await readFile(file, "utf8"));
  values.push(...Object.entries(entries).filter(([key]) => sensitive.test(key)).map(([, value]) => value));
}
const child = spawnSync(process.execPath, ["node_modules/vinext/dist/cli.js", "build"], {
  stdio: "inherit", env: { ...process.env, NOVI_BUILD_PROFILE: "cloud", NOVI_CLOUD_TARGET: target, WRANGLER_LOG_PATH: ".wrangler/cloud-build.log" },
});
if (child.error || child.status !== 0) { console.error("Cloud build failed."); process.exit(child.status || 1); }
await verifyCloudArtifact("dist", target, values);
const output = resolve("dist-cloud");
if (relative(resolve(process.cwd()), output) !== "dist-cloud") throw new Error("Cloud output must stay inside the workspace.");
await rm(output, { recursive: true, force: true });
await cp(resolve("dist"), output, { recursive: true });
console.log(`Verified ${target} Worker artifact: dist-cloud/server/wrangler.json. No deployment performed.`);
