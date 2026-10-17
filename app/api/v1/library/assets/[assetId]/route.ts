import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { parkAcquisition } from "@/modules/acquisition/cloud-queue";
import { setAssetSourcesAvailability } from "@/modules/media-sources/cloud-store";

export async function DELETE(_request: Request, context: { params: Promise<{ assetId: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to remove library files.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can remove library files.");
  const { assetId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return problem(400, "invalid_asset_id", "A valid asset ID is required.");
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "library_storage_unavailable", "Library storage is unavailable.");
  await ensureNoviSchema(database);
  const asset = await database.prepare("SELECT acquisition_id AS acquisitionId FROM media_assets WHERE id = ?").bind(assetId).first<{ acquisitionId: string | null }>();
  // Stop queue advancement before removing the file. The cloud queue operation
  // fences any previous lease holder so it cannot publish a later state update.
  await parkAcquisition(database, asset?.acquisitionId || assetId, "Removed from the Novi library.");
  await setAssetSourcesAvailability(database, assetId, false);
  try { await new LocalLibraryClient().deleteAsset(assetId); } catch { /* A file already gone must still clear its rows. */ }
  await database.batch([
    database.prepare("DELETE FROM media_streams WHERE asset_id = ?").bind(assetId),
    database.prepare("DELETE FROM media_files WHERE asset_id = ?").bind(assetId),
    database.prepare("DELETE FROM media_assets WHERE id = ?").bind(assetId),
  ]);
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library asset error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
