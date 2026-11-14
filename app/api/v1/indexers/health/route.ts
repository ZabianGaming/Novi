import { listSanitizedConfigurations } from "@/modules/indexers/store";
import { policyStorageResponse } from "@/modules/settings/cloud-policy-store";
import { json } from "@/modules/http/problem";

export async function GET() {
  try {
  const providers = await listSanitizedConfigurations();
  return json({ state: providers.some((provider) => provider.enabled) ? "configured" : "unconfigured", providers });
  } catch (error) { return policyStorageResponse(error, "Indexer status error") ?? json({ detail: "Indexer settings could not be loaded." }, { status: 502 }); }
}
