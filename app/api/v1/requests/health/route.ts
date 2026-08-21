import { getArrConfigurations } from "@/modules/arr/config";

export function GET() {
  const configurations = getArrConfigurations();
  return Response.json({
    providers: Object.values(configurations).map(({ kind, name, configured }) => ({ provider: kind, name, state: configured ? "configured" : "unconfigured" })),
  }, { headers: { "cache-control": "no-store" } });
}
