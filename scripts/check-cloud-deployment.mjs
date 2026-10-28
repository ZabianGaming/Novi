import { readFile } from "node:fs/promises";
import { assertCloudDeploymentIdentity } from "../modules/deployment/profile.ts";
import { verifyCloudArtifact } from "./cloud-artifact.mjs";
import { validateCloudSecrets } from "./cloud-secrets.mjs";

const [target, path] = process.argv.slice(2);
if (!["preview", "production"].includes(target) || !path || process.argv.length !== 4) throw new Error("Usage: node scripts/check-cloud-deployment.mjs preview|production <private-secrets.json>");
try {
  const secrets = JSON.parse(await readFile(path, "utf8"));
  const credentials = await validateCloudSecrets(secrets);
  const config = await verifyCloudArtifact("dist-cloud", target, credentials);
  assertCloudDeploymentIdentity({ ...config.vars, ...secrets });
  console.log(`Validated ${target} artifact and deployment identity. Values were not printed. No upload, migration or deployment performed.`);
  if (secrets.NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT === "true") console.log("Shared-project preview explicitly enabled: personal account data is shared; maintenance/cleanup must remain disabled.");
} catch {
  console.error("Cloud deployment check failed. Check the target, required fields, HTTPS origins, key lengths, project/server pins and shared-project consent. No values are shown.");
  process.exitCode = 1;
}
