import { resolve } from "node:path";

export function cloudBuildTarget(environment = process.env) {
  const target = environment.NOVI_CLOUD_TARGET ?? "preview";
  if (target !== "preview" && target !== "production") throw new Error("NOVI_CLOUD_TARGET must be preview or production.");
  if (environment.CLOUDFLARE_ENV) throw new Error("Cloud builds use NOVI_CLOUD_TARGET; do not also set CLOUDFLARE_ENV.");
  return target;
}

/** Vinext loads the local dotenv files before loading Vite config. Remove app
 * values before plugins inspect them; cloud secrets belong only in Workers. */
export function isolateCloudBuildEnvironment(environment = process.env) {
  for (const key of Object.keys(environment)) {
    if (/^(?:NOVI_|SUPABASE_|NEXT_PUBLIC_|VITE_|TVDB_|TMDB_|TORBOX_|SUBDL_|OPENSUBTITLES_|OPENLIBRARY_|RESEND_)/.test(key)
      && !["NOVI_BUILD_PROFILE", "NOVI_CLOUD_TARGET"].includes(key)) delete environment[key];
  }
  environment.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false";
  environment.CLOUDFLARE_INCLUDE_PROCESS_ENV = "false";
}

/** Cron Triggers run in UTC; 07:00–10:45 UTC covers 03:00–06:00 America/New_York in
 * both EST and EDT. The code checks the exact window (modules/maintenance/schedule.ts). */
export const PRODUCTION_MAINTENANCE_CRONS = ["*/15 7-10 * * *"] as const;

export function myContentImportsWorkflow(workerName: string) {
  return { name: `${workerName}-my-content-imports`, binding: "MY_CONTENT_IMPORTS", class_name: "MyContentImportWorkflow" };
}

/** Background pack finder (issue #38): adopts long-term packs after playback starts. */
export function packConsolidationWorkflow(workerName: string) {
  return { name: `${workerName}-pack-consolidation`, binding: "PACK_CONSOLIDATION", class_name: "PackConsolidationWorkflow" };
}

/** Background link finder: saves links for listed titles and for plays that hit busy search sources. */
export function linkFinderWorkflow(workerName: string) {
  return { name: `${workerName}-link-finder`, binding: "LINK_FINDER", class_name: "LinkFinderWorkflow" };
}

export function cloudWorkerConfig(target: "preview" | "production") {
  const name = target === "production" ? "novi" : "novi-cloud-preview";
  return {
    name,
    workflows: [myContentImportsWorkflow(name), packConsolidationWorkflow(name), linkFinderWorkflow(name)],
    workers_dev: true,
    observability: { enabled: true, logs: { enabled: target === "preview", invocation_logs: target === "preview" } },
    // Only production runs scheduled maintenance; the preview shares its database.
    triggers: { crons: target === "production" ? [...PRODUCTION_MAINTENANCE_CRONS] : [] },
    vars: {
      NOVI_DEPLOYMENT_ENVIRONMENT: target,
      NOVI_CLOUD_MAINTENANCE_ENABLED: "false",
      NOVI_RETENTION_EXECUTION_ENABLED: "false",
      NOVI_SCHEDULED_MAINTENANCE_ENABLED: target === "production" ? "true" : "false",
    },
  };
}

export const cloudBuildEnvDirectory = resolve(process.cwd(), "cloud", "build-environment");
