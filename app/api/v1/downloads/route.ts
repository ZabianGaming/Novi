import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";
import { getGuardedTorBoxSource } from "@/modules/torbox/stream-guard";
import { parsePlaybackTarget } from "@/app/watch/playback-target";

export async function POST(request: Request) {
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to download." }, { status: 401 });
  let href: string;
  try { const body = await request.json() as { href?: unknown }; if (typeof body.href !== "string" || body.href.length > 8000) throw new Error(); href = body.href; parsePlaybackTarget(href); }
  catch { return Response.json({ detail: "A valid Novi playback address is required." }, { status: 400 }); }
  const worker = new LocalLibraryClient(); const sessionId = `download_${crypto.randomUUID().replaceAll("-", "")}`;
  let handleId: string | null = null;
  try {
    const target = parsePlaybackTarget(href);
    const source = target.assetId ? null : await getGuardedTorBoxSource(Number(target.torrentId), Number(target.fileId));
    const handle = await worker.openSource({ provider: target.assetId ? "local" : "torbox", providerKey: target.assetId || `${target.torrentId}:${target.fileId}`, sourceId: sessionId, sessionId, supportsRange: true, ...(source ? { input: source.url.toString() } : {}) });
    handleId = handle.handleId;
    const context = target.context;
    const suffix = context?.mediaType === "series" ? ` - S${context.seasonNumber}E${context.episodeNumber}${context.episodeName ? ` - ${context.episodeName}` : ""}` : "";
    const job = await worker.createDownload(user.id, { handleId, fileName: `${context?.name || "Novi download"}${suffix}` });
    if (request.signal.aborted) { await worker.removeDownload(user.id, job.id).catch(() => {}); return new Response(null, { status: 499 }); }
    return Response.json(job, { status: 201, headers: { "cache-control": "private, no-store" } });
  } catch { return Response.json({ detail: "Could not prepare this download. Another conversion may be running; try again shortly." }, { status: 503 }); }
  finally { if (handleId) await worker.releaseSource(handleId, sessionId).catch(() => {}); }
}
