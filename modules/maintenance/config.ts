
export interface MaintenanceAvailability { enabled: boolean; reason: string | null }

/**
 * Whether this deployment runs scheduled maintenance.
 * Only the production Worker, with NOVI_SCHEDULED_MAINTENANCE_ENABLED=true and its
 * production pins. A preview never runs it while it shares the production database,
 * whatever its variables say.
 */
export function scheduledMaintenanceAvailability(environment: Record<string, string | undefined> = process.env): MaintenanceAvailability {
  const flag = environment.NOVI_SCHEDULED_MAINTENANCE_ENABLED;
  if (environment.NOVI_DEPLOYMENT_ENVIRONMENT !== "production" || environment.NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT === "true")
    return { enabled: false, reason: "Scheduled maintenance is disabled on previews while they share the production database." };
  if (flag !== "true") return { enabled: false, reason: "Scheduled maintenance is not enabled for this deployment." };
  const serverId = environment.NOVI_SERVER_ID?.trim();
  if (!serverId || serverId !== environment.NOVI_PRODUCTION_SERVER_ID?.trim()) return { enabled: false, reason: "Scheduled maintenance requires the production server identity." };
  return { enabled: true, reason: null };
}
