import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";

/** Release the compatible stream for a local library asset when a viewer stops watching. */
export async function DELETE(_request: Request, context: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await context.params;
  if (!/^[a-f0-9-]{36}$/i.test(assetId)) return problem(400, "invalid_playback_artifact", "The playback artifact is invalid.");
  try { await new LocalLibraryClient().stopPlayback(assetId); }
  catch (error) { if (error instanceof LocalLibraryError) return problem(error.status, error.code, error.message); return problem(502, "playback_stop_failed", "The compatible stream could not be released."); }
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
