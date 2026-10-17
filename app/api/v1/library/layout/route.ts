import { LayoutError, validateLayout, type LibraryMediaType } from "@/modules/library/layout";
import { LocalLibraryClient } from "@/modules/library/client";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { getLibrarySettings, saveLibrarySettings } from "@/modules/library/settings";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ConfigurationStorageError } from "@/modules/settings/server-configuration";

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to read the library layout.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can read the library layout.");
  try { return Response.json(await getLibrarySettings(), { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { if (error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message); throw error; }
}

export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to change the library layout.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can change the library layout.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON layout document is required."); }
  try {
    // Only the worker can see the filesystem, so it judges every base before we
    // commit a layout that would send downloads somewhere unusable.
    const layout = validateLayout((value as Record<string, unknown> | null)?.layout);
    const stagingPath = typeof (value as Record<string, unknown> | null)?.stagingPath === "string" ? String((value as Record<string, unknown>).stagingPath).trim() : "";
    for (const mediaType of ["movie", "series", "audiobook"] as LibraryMediaType[]) {
      const base = layout[mediaType].base;
      if (!base) continue;
      if (!getLocalLibraryConfiguration().configured) return problem(503, "media_worker_unavailable", "The media worker is unavailable, so base paths cannot be checked.");
      let verdict; try { verdict = await new LocalLibraryClient().validateBase(base); }
      catch { return problem(503, "media_worker_unavailable", "The media worker is unavailable, so base paths cannot be checked."); }
      if (!verdict.allowed) return problem(422, "invalid_library_base", `${mediaType}: ${verdict.detail}`);
    }
    if (stagingPath) {
      if (!getLocalLibraryConfiguration().configured) return problem(503, "media_worker_unavailable", "The media worker is unavailable, so the staging path cannot be checked.");
      let verdict; try { verdict = await new LocalLibraryClient().validateBase(stagingPath); }
      catch { return problem(503, "media_worker_unavailable", "The media worker is unavailable, so the staging path cannot be checked."); }
      if (!verdict.allowed) return problem(422, "invalid_staging_path", `Staging: ${verdict.detail}`);
    }
    // Persist the complete map in the worker before the database commit. The
    // worker can then resolve existing assets immediately after a restart,
    // without waiting for the acquisition heartbeat.
    try {
      const client = new LocalLibraryClient();
      await client.configureRoots({ movie: layout.movie.base, series: layout.series.base, audiobook: layout.audiobook.base });
      await client.configureStaging(stagingPath);
    }
    catch { return problem(503, "media_worker_unavailable", "The media worker could not retain the configured library and staging paths."); }
    return Response.json(await saveLibrarySettings(value), { headers: { "cache-control": "private, no-store" } });
  }
  catch (error) { return error instanceof LayoutError || error instanceof ConfigurationStorageError ? problem(error.status, error.code, error.message) : problem(502, "layout_save_failed", "Novi could not save the library layout."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library layout error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
