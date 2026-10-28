import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { releaseTargets } from "./cloud-release.mjs";

export async function smokeCloudRelease(target, secretsFile, fetcher = fetch, expectedConfiguration) {
  if (!Object.hasOwn(releaseTargets, target)) throw new Error("Unknown release target.");
  const { publicUrl } = releaseTargets[target];
  const secrets = secretsFile ? JSON.parse(await readFile(secretsFile, "utf8")) : {};
  const request = (path, init = {}) => fetcher(new URL(path, publicUrl), { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) });
  const auth = await request("/api/v1/auth/config");
  assert.equal(auth.status, 200);
  assert.match(auth.headers.get("cache-control") ?? "", /no-store/);
  const configuration = await auth.json();
  assert.equal(configuration.configured, true);
  const project = new URL(configuration.url);
  assert.equal(project.protocol, "https:");
  assert.equal(project.origin, configuration.url);
  assert.ok(typeof configuration.publishableKey === "string" && configuration.publishableKey.trim());
  const expected = secretsFile ? { url: new URL(secrets.SUPABASE_URL).origin, publishableKey: secrets.SUPABASE_PUBLISHABLE_KEY.trim() } : expectedConfiguration;
  if (expected) {
    assert.equal(configuration.url, expected.url);
    assert.equal(configuration.publishableKey, expected.publishableKey);
  }
  const login = await request("/login");
  assert.equal(login.status, 200);
  const html = await login.text();
  assert.match(html, /Welcome back/);
  for (const [key, value] of Object.entries(secrets)) {
    if (/(?:SECRET(?:_KEY)?|ENCRYPTION_KEY|API_KEY|TOKEN|PASSWORD)$/.test(key) && value.length >= 12) assert.ok(!html.includes(value), "Private credential in login HTML");
  }
  const css = /href="([^"]+\.css(?:\?[^"]*)?)"/.exec(html)?.[1];
  assert.ok(css, "Login must reference built CSS");
  const stylesheetUrl = new URL(css, publicUrl);
  assert.equal(stylesheetUrl.origin, publicUrl, "Only inspect same-origin assets");
  const stylesheet = await request(stylesheetUrl.href);
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get("content-type") ?? "", /css/);
  await stylesheet.arrayBuffer();
  const denied = await request("/api/v1/profiles/streaming");
  assert.equal(denied.status, 401);
  await denied.arrayBuffer();
  const foreign = await request("/api/v1/auth/session", { method: "POST", headers: { origin: "https://foreign.invalid" } });
  assert.equal(foreign.status, 403);
  await foreign.arrayBuffer();
  return { url: configuration.url, publishableKey: configuration.publishableKey };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length < 3 || process.argv.length > 4) throw new Error("Usage: node scripts/smoke-cloud-release.mjs preview|production [private-secrets.json]");
    await smokeCloudRelease(process.argv[2], process.argv[3]);
    console.log("Hosted release smoke passed: configured auth, login/CSS, signed-out access and origin rejection. No account or media writes performed.");
  } catch {
    console.error("Hosted release smoke failed. Inspect the deployment and use the documented application rollback if needed. No response bodies or secret values are shown.");
    process.exitCode = 1;
  }
}
