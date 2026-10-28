import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertCloudDeploymentIdentity } from "../modules/deployment/profile.ts";
import { verifyCloudArtifact } from "./cloud-artifact.mjs";
import { validateCloudSecrets } from "./cloud-secrets.mjs";

export const releaseTargets = {
  preview: { ref: "refs/heads/develop", publicUrl: "https://novi-cloud-preview.kellar-drew.workers.dev" },
  production: { ref: "refs/heads/main", publicUrl: "https://novi.kellar-drew.workers.dev" },
};

export async function prepareCloudRelease({ target, ref, event, secretsJson, runnerTemp, artifactDirectory = "dist-cloud" }) {
  const release = Object.hasOwn(releaseTargets, target) ? releaseTargets[target] : null;
  if (!release || ref !== release.ref || !["push", "workflow_dispatch"].includes(event)) throw new Error("Cloud releases require the target's release branch.");
  if (!runnerTemp) throw new Error("A runner temporary directory is required.");
  // Never include JSON parse errors or supplied values in CI output.
  let secrets;
  try { secrets = JSON.parse(secretsJson); } catch { throw new Error("Invalid deployment secret JSON."); }
  const credentials = await validateCloudSecrets(secrets);
  const config = await verifyCloudArtifact(artifactDirectory, target, credentials);
  assertCloudDeploymentIdentity({ ...config.vars, ...secrets });
  if (new URL(secrets.NOVI_PUBLIC_URL).origin !== release.publicUrl) throw new Error("Deployment public URL does not match the release target.");
  if (new URL(secrets.SUPABASE_URL).origin !== new URL(secrets.NOVI_PRODUCTION_SUPABASE_URL).origin
    || (target === "preview" && secrets.NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT !== "true")) throw new Error("This installation uses one shared Supabase project with explicit preview consent.");
  const directory = join(resolve(runnerTemp), "novi-cloud-release");
  await mkdir(directory, { mode: 0o700 });
  const secretsFile = join(directory, "secrets.json");
  await writeFile(secretsFile, JSON.stringify(secrets), { mode: 0o600, flag: "wx" });
  return { secretsFile, publicUrl: release.publicUrl };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3 || !process.env.GITHUB_OUTPUT) throw new Error("GitHub release context is required.");
    const release = await prepareCloudRelease({ target: process.argv[2], ref: process.env.GITHUB_REF, event: process.env.GITHUB_EVENT_NAME,
      secretsJson: process.env.NOVI_CLOUD_SECRETS, runnerTemp: process.env.RUNNER_TEMP });
    await appendFile(process.env.GITHUB_OUTPUT, `secrets_file=${release.secretsFile}\npublic_url=${release.publicUrl}\n`);
    console.log("Validated release artifact, shared database identity and public URL. Temporary runtime secrets prepared.");
  } catch {
    console.error("Cloud release preparation failed. Check branch/event, environment secrets, deployment pins, public URL and artifact. No values are shown.");
    process.exitCode = 1;
  }
}
