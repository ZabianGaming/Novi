import { LayoutError } from "@/modules/library/layout";
import { getLibrarySettings, saveLibrarySettings } from "@/modules/library/settings";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to read the library layout.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can read the library layout.");
  return Response.json(await getLibrarySettings(), { headers: { "cache-control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to change the library layout.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can change the library layout.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON layout document is required."); }
  try { return Response.json(await saveLibrarySettings(value), { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof LayoutError ? problem(error.status, error.code, error.message) : problem(502, "layout_save_failed", "Novi could not save the library layout."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library layout error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
