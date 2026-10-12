import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to download." }, { status: 401 });
  const id = (await context.params).id;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return Response.json({ detail: "Invalid download." }, { status: 400 });
  try { return Response.json(await new LocalLibraryClient().downloadStatus(user.id, id), { headers: { "cache-control": "private, no-store" } }); }
  catch { return Response.json({ detail: "This download is unavailable or belongs to another account." }, { status: 404 }); }
}
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to download." }, { status: 401 });
  const id = (await context.params).id;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return Response.json({ detail: "Invalid download." }, { status: 400 });
  try { await new LocalLibraryClient().removeDownload(user.id, id); return new Response(null, { status: 204 }); }
  catch { return Response.json({ detail: "Download not found." }, { status: 404 }); }
}
