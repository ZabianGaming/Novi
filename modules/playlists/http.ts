import { getNoviUser } from "../accounts/supabase-server";
import { personalDataProblem } from "../accounts/personal-data-error";
import { PlaylistError } from "./store";
import { reportFailure } from "../observability/report-failure";

export type PlaylistContext = { params: Promise<{ playlistId: string }> };
export function json(value: unknown, status = 200) { return Response.json(value, { status, headers: { "cache-control": "private, no-store" } }); }
export async function body(request: Request): Promise<Record<string, unknown>> {
  // Bound streamed bodies as well as requests with Content-Length.
  if (Number(request.headers.get("content-length")) > 16384) throw new PlaylistError(413, "Request is too large.");
  const reader = request.body?.getReader(); if (!reader) throw new PlaylistError(400, "A JSON object is required.");
  let length = 0; const chunks: Uint8Array[] = [];
  try { while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 16384) { await reader.cancel(); throw new PlaylistError(413, "Request is too large."); } chunks.push(value); } }
  finally { reader.releaseLock(); }
  try { const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; } const value = JSON.parse(new TextDecoder().decode(bytes)); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); return value; }
  catch { throw new PlaylistError(400, "A valid JSON object is required."); }
}
/** `operation` names a write (create, add-item...) so a failure is recorded for Settings > Diagnostics. */
export async function authenticated(action: (userId: string) => Promise<Response>, operation?: string): Promise<Response> {
  let userId: string | null = null;
  try { const user = await getNoviUser(); if (!user) throw new PlaylistError(401, "Sign in to manage playlists."); userId = user.id; return await action(user.id); }
  catch (error) {
    // Validation answers (400, 404, 409) are normal; storage failures are what get recorded.
    if (operation && (!(error instanceof PlaylistError) || error.status >= 500)) {
      await reportFailure({ code: "playlist.save_failed", category: "playlists", severity: "error", message: `Novi could not ${operation.replace("-", " ")} a playlist.`, subject: operation, userId });
    }
    if (!(error instanceof PlaylistError)) return personalDataProblem(error, "Playlist error"); const status = error.status; return Response.json({ title: "Playlist error", status, detail: error.message }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
}
