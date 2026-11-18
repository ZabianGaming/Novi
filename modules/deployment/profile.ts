type DeploymentMode = "local" | "cloud";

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

/** Separate projects by default. An explicitly authorized shared-project preview
 * still needs its own namespace and must keep all maintenance disabled. */
export function assertCloudDeploymentIdentity(environment: Record<string, string | undefined> = process.env) {
  if (deploymentMode(environment) !== "cloud") return;
  const target = environment.NOVI_DEPLOYMENT_ENVIRONMENT;
  const id = environment.NOVI_SERVER_ID ?? "", productionId = environment.NOVI_PRODUCTION_SERVER_ID ?? "";
  if (!["preview", "production"].includes(target ?? "") || ![id, productionId].every(value => /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(value))) throw new Error("Cloud deployment identity is incomplete.");
  const origin = (value: string | undefined) => { try { const url = new URL(value ?? ""); return url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash ? url.origin : null; } catch { return null; } };
  const project = origin(environment.SUPABASE_URL), productionProject = origin(environment.NOVI_PRODUCTION_SUPABASE_URL);
  if (!project || !productionProject || !origin(environment.NOVI_PUBLIC_URL)) throw new Error("Cloud deployment URLs must be explicit HTTPS origins.");
  const consent = environment.NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT;
  if (consent !== undefined && consent !== "true" && consent !== "false") throw new Error("Shared preview consent must be true or false.");
  const shared = consent === "true";
  if (target === "preview" ? id === productionId || project === productionProject && !shared : shared || id !== productionId || project !== productionProject) throw new Error("Cloud preview requires a distinct server and explicit shared-project consent; production must match its pins.");
  if (target === "preview" && shared && ["NOVI_CLOUD_MAINTENANCE_ENABLED", "NOVI_RETENTION_EXECUTION_ENABLED", "NOVI_RESUME_EXPIRY_ENABLED", "NOVI_SCHEDULED_MAINTENANCE_ENABLED"].some(key => environment[key] !== undefined && environment[key] !== "false")) throw new Error("Shared-project previews must keep maintenance and cleanup disabled.");
  if (!environment.SUPABASE_PUBLISHABLE_KEY?.trim() || !environment.SUPABASE_SECRET_KEY?.trim() || !environment.NOVI_OWNER_EMAIL?.trim()
    || (environment.NOVI_CONFIG_ENCRYPTION_KEY?.length ?? 0) < 32 || (environment.NOVI_PLAYBACK_TOKEN_SECRET?.length ?? 0) < 32) throw new Error("Cloud deployment credentials are incomplete.");
}
