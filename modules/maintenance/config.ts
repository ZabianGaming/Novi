import { deploymentMode } from "../deployment/profile.ts";

export interface MaintenanceAvailability { enabled: boolean; reason: string | null }

/**
 * Whether this deployment runs scheduled maintenance.
 * - Hosted: only the production Worker, with NOVI_SCHEDULED_MAINTENANCE_ENABLED=true
 *   and its production pins. A preview never runs it while it shares the
 *   production database, whatever its variables say.
 * - Local: on whenever Supabase is configured, unless set to "false".
 */
export function scheduledMaintenanceAvailability(environment: Record<string, string | undefined> = process.env): MaintenanceAvailability {
  const flag = environment.NOVI_SCHEDULED_MAINTENANCE_ENABLED;
  if (deploymentMode(environment) === "cloud") {
    if (environment.NOVI_DEPLOYMENT_ENVIRONMENT !== "production" || environment.NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT === "true")
      return { enabled: false, reason: "Scheduled maintenance is disabled on previews while they share the production database." };
    if (flag !== "true") return { enabled: false, reason: "Scheduled maintenance is not enabled for this deployment." };
    const serverId = environment.NOVI_SERVER_ID?.trim();
    if (!serverId || serverId !== environment.NOVI_PRODUCTION_SERVER_ID?.trim()) return { enabled: false, reason: "Scheduled maintenance requires the production server identity." };
    return { enabled: true, reason: null };
  }
  if (flag === "false") return { enabled: false, reason: "Scheduled maintenance is turned off (NOVI_SCHEDULED_MAINTENANCE_ENABLED=false)." };
  const supabase = environment.SUPABASE_URL?.trim() && (environment.SUPABASE_SECRET_KEY || environment.SUPABASE_SERVICE_ROLE_KEY)?.trim()
    && /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(environment.NOVI_SERVER_ID?.trim() ?? "");
  if (!supabase) return { enabled: false, reason: "Scheduled maintenance needs Supabase (SUPABASE_URL, SUPABASE_SECRET_KEY and NOVI_SERVER_ID)." };
  return { enabled: true, reason: null };
}
