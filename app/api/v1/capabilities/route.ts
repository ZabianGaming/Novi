import { deploymentCapabilities } from "@/modules/deployment/capabilities";
import { moduleRegistry } from "@/modules/registry";

export function GET() {
  return Response.json({ ...moduleRegistry.capabilities(), deployment: deploymentCapabilities() }, {
    headers: { "cache-control": "no-store" },
  });
}
