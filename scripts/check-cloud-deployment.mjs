import { readFile } from "node:fs/promises";
import { assertCloudDeploymentIdentity } from "../modules/deployment/profile.ts";
import { verifyCloudArtifact } from "./cloud-artifact.mjs";

const [target, path] = process.argv.slice(2);
if (!["preview", "production"].includes(target) || !path || process.argv.length !== 4) throw new Error("Usage: node scripts/check-cloud-deployment.mjs preview|production <private-secrets.json>");
try {
  const required = JSON.parse(await readFile(new URL("../cloud/secrets.example.json", import.meta.url), "utf8"));
  const allowed = new Set([...Object.keys(required), "TVDB_API_KEY", "TVDB_SUBSCRIBER_PIN", "TMDB_READ_ACCESS_TOKEN", "TORBOX_API_KEY", "SUBDL_API_KEY", "OPENSUBTITLES_API_KEY", "OPENLIBRARY_CONTACT_EMAIL", "RESEND_API_KEY", "RESEND_FROM_EMAIL", "NOVI_SERVER_ACCESS_CODE", "NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE"]);
  const secrets = JSON.parse(await readFile(path, "utf8"));
  if (!secrets || Array.isArray(secrets) || typeof secrets !== "object" || Object.entries(secrets).some(([key, value]) => !allowed.has(key) || typeof value !== "string")) throw new Error("Invalid or unsupported secret keys.");
  if (secrets.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE !== undefined && !["true", "false"].includes(secrets.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE)) throw new Error("Invalid credential consent value.");
  const config = await verifyCloudArtifact("dist-cloud", target, Object.values(secrets));
  assertCloudDeploymentIdentity({ ...config.vars, ...secrets });
  console.log(`Validated ${target} artifact and isolated deployment identity. Values were not printed. No upload, migration or deployment performed.`);
} catch {
  console.error("Cloud deployment check failed. Check the artifact target, required secret fields, HTTPS origins, key lengths and isolated preview project/server pins. No values are shown.");
  process.exitCode = 1;
}
