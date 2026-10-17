import { listSanitizedConfigurations } from "@/modules/indexers/store";
import { policyStorageResponse } from "@/modules/settings/cloud-policy-store";

export async function GET() {
  try {
  const providers = await listSanitizedConfigurations();
  return Response.json({ state: providers.some((provider) => provider.enabled) ? "configured" : "unconfigured", providers }, {
    headers: { "cache-control": "no-store" },
  });
  } catch (error) { return policyStorageResponse(error, "Indexer status error") ?? Response.json({ detail: "Indexer settings could not be loaded." }, { status: 502, headers: { "cache-control": "no-store" } }); }
}
