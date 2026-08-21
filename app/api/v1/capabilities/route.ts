import { moduleRegistry } from "@/modules/registry";

export function GET() {
  return Response.json(moduleRegistry.capabilities(), {
    headers: { "cache-control": "no-store" },
  });
}
