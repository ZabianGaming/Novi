import { getIndexerConfigurations } from "@/modules/indexers/config";

export function GET() {
  const providers = getIndexerConfigurations().map(({ id, name, protocol, enabled, priority, categories }) => ({ id, name, protocol, enabled, priority, categories }));
  return Response.json({ state: providers.some((provider) => provider.enabled) ? "configured" : "unconfigured", providers }, {
    headers: { "cache-control": "no-store" },
  });
}
