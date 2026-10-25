import { cloudMaintenanceAuthorized, cloudMaintenanceConfiguration, CloudMaintenanceConfigurationError } from "@/modules/tasks/cloud-configuration";
import { runCloudMaintenance } from "@/modules/tasks/cloud-maintenance";

/** Separate from the loopback worker token and from viewer/admin sessions. */
export async function POST(request: Request) {
  try {
    if (!await cloudMaintenanceAuthorized(request.headers.get("authorization"))) return problem(401, "maintenance_token_required", "A cloud maintenance token is required.");
    if (!cloudMaintenanceConfiguration()) return problem(409, "cloud_maintenance_disabled", "Cloud maintenance is disabled for this deployment.");
    return Response.json(await runCloudMaintenance(undefined, request.signal), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof CloudMaintenanceConfigurationError) return problem(503, error.code, error.message);
    return problem(503, "cloud_maintenance_failed", "Cloud maintenance did not complete. Durable work will be recovered by a later tick.");
  }
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "Cloud maintenance unavailable", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } });
}
