export type DeploymentMode = "local" | "cloud";

/** Deployment-only switch. Supabase-backed local servers remain local by default. */
export function deploymentMode(environment: Record<string, string | undefined> = process.env): DeploymentMode {
  const mode = environment.NOVI_DEPLOYMENT_MODE ?? "local";
  if (mode !== "local" && mode !== "cloud") throw new Error("NOVI_DEPLOYMENT_MODE must be local or cloud.");
  return mode;
}

export const CLOUD_OPERATIONAL_STORES = [
  "NOVI_CONFIGURATION_STORE", "NOVI_CATALOG_STORE", "NOVI_SOURCE_STORE",
  "NOVI_PLAYBACK_STORE", "NOVI_POLICY_STORE", "NOVI_JOB_STORE",
  "NOVI_EVENT_STORE", "NOVI_ACTIVITY_STORE", "NOVI_BACKUP_STORE",
] as const;

/** Do not silently fall back to a local database in an explicitly cloud deployment. */
export function assertCloudOperationalStores(environment: Record<string, string | undefined> = process.env) {
  const missing = CLOUD_OPERATIONAL_STORES.filter(key => environment[key] !== "supabase");
  if (missing.length) throw new Error(`Cloud deployment requires Supabase storage: ${missing.join(", ")}.`);
}
