import { assertCloudDeploymentIdentity } from "../modules/deployment/profile.ts";
import { verifyCloudArtifact } from "./cloud-artifact.mjs";
import { validateCloudSecrets } from "./cloud-secrets.mjs";

export const releaseTargets = {
  preview: { publicUrl: "https://novi-cloud-preview.kellar-drew.workers.dev" },
  production: { publicUrl: "https://novi.kellar-drew.workers.dev" },
};

export function assertReleaseBranch(target, ref) {
  const branch = ref?.startsWith("refs/heads/") ? ref.slice(11) : "";
  if (!Object.hasOwn(releaseTargets, target) || !branch || branch === "HEAD"
    || (target === "production" ? branch !== "main" : ["main", "develop"].includes(branch))) {
    throw new Error("Preview releases require a feature branch; production releases require main.");
  }
}

/** Validate the built target; validate replacement credentials only when explicitly supplied. */
export async function prepareCloudRelease({ target, ref, event = "manual", secretsJson, artifactDirectory = "dist-cloud" }) {
  assertReleaseBranch(target, ref);
  if (event !== "manual") throw new Error("Hosted releases run locally, not from GitHub events.");
  if (secretsJson === undefined) {
    await verifyCloudArtifact(artifactDirectory, target);
    return { publicUrl: releaseTargets[target].publicUrl };
  }
  let secrets;
  try { secrets = JSON.parse(secretsJson); } catch { throw new Error("Invalid deployment secret JSON."); }
  const credentials = await validateCloudSecrets(secrets);
  const config = await verifyCloudArtifact(artifactDirectory, target, credentials);
  assertCloudDeploymentIdentity({ ...config.vars, ...secrets });
  const release = releaseTargets[target];
  if (new URL(secrets.NOVI_PUBLIC_URL).origin !== release.publicUrl) throw new Error("Deployment public URL does not match the release target.");
  if (new URL(secrets.SUPABASE_URL).origin !== new URL(secrets.NOVI_PRODUCTION_SUPABASE_URL).origin
    || (target === "preview" && secrets.NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT !== "true")) throw new Error("This installation uses one shared Supabase project with explicit preview consent.");
  return { publicUrl: release.publicUrl };
}
