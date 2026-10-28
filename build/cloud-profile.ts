import { resolve } from "node:path";
import { CLOUD_OPERATIONAL_STORES } from "../modules/deployment/profile.ts";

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

export function cloudWorkerConfig(target: "preview" | "production") {
  return {
    name: target === "production" ? "novi" : "novi-cloud-preview",
    workers_dev: true,
    vars: {
      NOVI_DEPLOYMENT_MODE: "cloud",
      NOVI_DEPLOYMENT_ENVIRONMENT: target,
      ...Object.fromEntries(CLOUD_OPERATIONAL_STORES.map(key => [key, "supabase"])),
      NOVI_CLOUD_MAINTENANCE_ENABLED: "false",
      NOVI_RETENTION_EXECUTION_ENABLED: "false",
      NOVI_RESUME_EXPIRY_ENABLED: "false",
    },
  };
}

export const cloudBuildEnvDirectory = resolve(process.cwd(), "cloud", "build-environment");
