import { deploymentMode, assertCloudOperationalStores } from "../deployment/profile.ts";

export class CloudMaintenanceConfigurationError extends Error {
  readonly status = 503;
  readonly code = "cloud_maintenance_unavailable";
  constructor() { super("Cloud maintenance configuration is incomplete or its target is not isolated."); }
}

/** Opt-in, pinned namespace. Preview must name a distinct server from production. */
export function cloudMaintenanceConfiguration() {
  if (deploymentMode() !== "cloud" || process.env.NOVI_CLOUD_MAINTENANCE_ENABLED !== "true") return null;
  assertCloudOperationalStores();
  const serverId = process.env.NOVI_SERVER_ID?.trim();
  const target = process.env.NOVI_CLOUD_MAINTENANCE_SERVER_ID?.trim();
  const production = process.env.NOVI_PRODUCTION_SERVER_ID?.trim();
  const environment = process.env.NOVI_DEPLOYMENT_ENVIRONMENT;
  if (!serverId || target !== serverId || !production || !["production", "preview"].includes(environment || "")
    || environment === "production" && serverId !== production
    || environment === "preview" && serverId === production) throw new CloudMaintenanceConfigurationError();
  return { serverId, environment };
}

export async function cloudMaintenanceAuthorized(authorization: string | null) {
  const token = process.env.NOVI_CLOUD_MAINTENANCE_TOKEN;
  if (!token || token.length < 32 || token.length > 4096 || token.trim() !== token) throw new CloudMaintenanceConfigurationError();
  if (!authorization || authorization.length > 4103) return false;
  const digest = (value: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [expected, supplied] = await Promise.all([digest(`Bearer ${token}`), digest(authorization)]);
  const a = new Uint8Array(expected), b = new Uint8Array(supplied);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}
