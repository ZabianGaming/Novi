import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";
import { verifyDownloadTicket } from "@/modules/downloads/ticket";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const id = (await context.params).id;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return Response.json({ detail: "Invalid download." }, { status: 400 });
  const ticket = new URL(request.url).searchParams.get("ticket");
  const grant = ticket ? await verifyDownloadTicket(ticket, id) : null;
  const user = ticket ? null : await getNoviUser();
  const owner = grant?.owner || user?.id;
  if (!owner) { console.info(JSON.stringify({ event: "download_file_rejected", at: new Date().toISOString(), downloadId: id, status: 401, client: request.headers.get("user-agent")?.slice(0, 160) || "unknown" })); return Response.json({ detail: "Sign in or open a fresh download link." }, { status: 401 }); }
  const worker = new LocalLibraryClient();
  try {
    const job = await worker.downloadStatus(owner, id);
    if (job.state !== "ready") return Response.json({ detail: "This file is not ready." }, { status: 409 });
    const upstream = await worker.downloadFile(owner, id, request.headers.get("range"), request.method === "HEAD", request.signal);
    console.info(JSON.stringify({ event: "download_file_request", at: new Date().toISOString(), downloadId: id, method: request.method, status: upstream.status, range: request.headers.get("range")?.slice(0, 100) || null, client: request.headers.get("user-agent")?.slice(0, 160) || "unknown" }));
    if (!upstream.ok) { await upstream.body?.cancel(); return Response.json({ detail: "This file is no longer available. Prepare it again from Downloads." }, { status: upstream.status, headers: { "cache-control": "private, no-store" } }); }
    const headers = new Headers({ "content-type": "video/mp4", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="Novi-download.mp4"; filename*=UTF-8''${encodeURIComponent(job.fileName).replace(/'/g, "%27")}` });
    headers.set("referrer-policy", "no-referrer");
    for (const key of ["content-length", "content-range", "accept-ranges"]) { const value = upstream.headers.get(key); if (value) headers.set(key, value); }
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch { return Response.json({ detail: "This prepared file is unavailable. Retry the download." }, { status: 404 }); }
}
export const HEAD = GET;
