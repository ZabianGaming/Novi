import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { deleteIndexerConfiguration, IndexerStoreError, listSanitizedConfigurations, saveIndexerConfiguration, setIndexerEnabled } from "@/modules/indexers/store";
import { policyStorageResponse } from "@/modules/settings/cloud-policy-store";

export async function GET() {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  try { return Response.json({ configurations: await listSanitizedConfigurations() }, { headers: { "cache-control": "no-store" } }); }
  catch (error) { return policyStorageResponse(error) ?? problem(502, "indexer_list_failed", "Novi could not load indexer settings."); }
}

export async function POST(request: Request) {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  let input: unknown;
  try { input = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  try {
    await saveIndexerConfiguration({
      id: text(value.id), definitionId: text(value.definitionId), name: text(value.name),
      protocol: value.protocol === "newznab" ? "newznab" : "torznab", baseUrl: text(value.baseUrl), apiKey: text(value.apiKey), enabled: value.enabled !== false,
      priority: typeof value.priority === "number" ? value.priority : 25,
      categories: Array.isArray(value.categories) ? value.categories.filter((item): item is number => Number.isSafeInteger(item) && item > 0) : [],
      allowPrivateAddress: value.allowPrivateAddress === true,
    });
    return Response.json({ saved: true }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const storage = policyStorageResponse(error); if (storage) return storage;
    if (error instanceof IndexerStoreError) return problem(error.status, error.code, error.message);
    return problem(500, "indexer_save_failed", "The indexer configuration could not be saved.");
  }
}

export async function DELETE(request: Request) {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  const id = new URL(request.url).searchParams.get("id")?.trim() || "";
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id)) return problem(400, "invalid_indexer_id", "Indexer ID is invalid.");
  try { await deleteIndexerConfiguration(id); return new Response(null, { status: 204 }); }
  catch (error) { const storage = policyStorageResponse(error); if (storage) return storage; if (error instanceof IndexerStoreError) return problem(error.status, error.code, error.message); return problem(500, "indexer_delete_failed", "The indexer configuration could not be removed."); }
}

export async function PATCH(request: Request) {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  let input: unknown; try { input = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const id = text(value.id);
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id) || typeof value.enabled !== "boolean") return problem(400, "invalid_indexer_update", "A valid indexer and enabled state are required.");
  try { await setIndexerEnabled(id, value.enabled); return Response.json({ updated: true }, { headers: { "cache-control": "no-store" } }); }
  catch (error) { const storage = policyStorageResponse(error); if (storage) return storage; if (error instanceof IndexerStoreError) return problem(error.status, error.code, error.message); return problem(500, "indexer_update_failed", "The indexer configuration could not be updated."); }
}

function text(value: unknown) { return typeof value === "string" ? value.trim() : ""; }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Indexer settings error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
