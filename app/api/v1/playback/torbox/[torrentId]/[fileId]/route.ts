import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";

/** Release the shared compatible stream when a viewer stops watching. */
export async function DELETE(_request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
  const { torrentId: rawTorrentId, fileId: rawFileId } = await context.params;
  const torrentId = Number(rawTorrentId); const fileId = Number(rawFileId);
  if (!Number.isSafeInteger(torrentId) || torrentId <= 0 || !Number.isSafeInteger(fileId) || fileId < 0) return problem(400, "invalid_playback_artifact", "The playback artifact is invalid.");
  try { await new LocalLibraryClient().stopRemotePlayback(torrentId, fileId); }
  catch (error) { if (error instanceof LocalLibraryError) return problem(error.status, error.code, error.message); return problem(502, "playback_stop_failed", "The compatible stream could not be released."); }
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
