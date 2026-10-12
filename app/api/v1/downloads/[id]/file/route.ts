import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to download." }, { status: 401 });
  const id = (await context.params).id;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return Response.json({ detail: "Invalid download." }, { status: 400 });
  const worker = new LocalLibraryClient();
  try {
    const job = await worker.downloadStatus(user.id, id);
    if (job.state !== "ready") return Response.json({ detail: "This file is not ready." }, { status: 409 });
    const upstream = await worker.downloadFile(user.id, id, request.headers.get("range"), request.method === "HEAD", request.signal);
    const headers = new Headers({ "content-type": "video/mp4", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="Novi-download.mp4"; filename*=UTF-8''${encodeURIComponent(job.fileName).replace(/'/g, "%27")}` });
    for (const key of ["content-length", "content-range", "accept-ranges"]) { const value = upstream.headers.get(key); if (value) headers.set(key, value); }
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch { return Response.json({ detail: "This prepared file is unavailable. Retry the download." }, { status: 404 }); }
}
export const HEAD = GET;
