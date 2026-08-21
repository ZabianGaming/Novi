import { listSanitizedConfigurations } from "@/modules/indexers/store";

export async function GET() {
  const providers = await listSanitizedConfigurations();
  return Response.json({ state: providers.some((provider) => provider.enabled) ? "configured" : "unconfigured", providers }, {
    headers: { "cache-control": "no-store" },
  });
}
