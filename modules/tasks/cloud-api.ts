import { deploymentMode } from "../deployment/profile.ts";
import { cloudMaintenanceConfiguration } from "./cloud-configuration.ts";

/** Reject disabled/misconfigured cloud administration before any durable write. */
export function cloudTaskApiGuard() {
  if (deploymentMode() !== "cloud") return null;
  try {
    if (cloudMaintenanceConfiguration()) return null;
    return Response.json({ detail: "Cloud maintenance is disabled for this deployment." }, { status: 409, headers: { "cache-control": "private, no-store" } });
  } catch {
    return Response.json({ detail: "Cloud maintenance configuration is unavailable." }, { status: 503, headers: { "cache-control": "private, no-store" } });
  }
}
