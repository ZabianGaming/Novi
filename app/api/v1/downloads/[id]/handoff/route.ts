import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";
import { issueDownloadTicket } from "@/modules/downloads/ticket";
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to download." }, { status: 401 });
  const id = (await context.params).id;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return Response.json({ detail: "Invalid download." }, { status: 400 });
  try {
    const job = await new LocalLibraryClient().downloadStatus(user.id, id).catch(() => null);
    if (!job) return Response.json({ detail: "The prepared file expired or is unavailable. Start again." }, { status: 410 });
    if (job.state !== "ready") return Response.json({ detail: "Prepare this file again before downloading." }, { status: 409 });
    const ticket = await issueDownloadTicket(id, user.id);
    return Response.json({ href: `/downloads/${id}/save?ticket=${encodeURIComponent(ticket)}`, fileHref: `/api/v1/downloads/${id}/file?ticket=${encodeURIComponent(ticket)}`, fileName: job.fileName }, { headers: { "cache-control": "private, no-store" } });
  } catch { return Response.json({ detail: "The prepared file or signing configuration is unavailable. Start again or contact the server owner." }, { status: 503 }); }
}
