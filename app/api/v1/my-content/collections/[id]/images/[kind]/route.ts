import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { checkImage, deleteArtwork, saveArtwork, ArtworkInputError } from "@/modules/my-content/artwork";
import { CollectionStorageError } from "@/modules/my-content/collections";
import { json, noContent, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content artwork error");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 1_048_576;
type Context = { params: Promise<{ id: string; kind: string }> };

async function guarded(context: Context, run: (id: string, kind: "poster" | "wallpaper") => Promise<Response>) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content collections.");
  const { id, kind } = await context.params;
  if (!UUID.test(id) || (kind !== "poster" && kind !== "wallpaper")) return notFound();
  try { return await run(id, kind); }
  catch (error) {
    if (error instanceof ArtworkInputError) return problem(error.status, error.code, error.message);
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Artwork needs the database update. Ask the owner to run the My Content artwork migration." : "Artwork is temporarily unavailable. Try again shortly.");
    throw error;
  }
}
const notFound = () => problem(404, "collection_not_found", "That collection no longer exists.");

/** Reads at most LIMIT + 1 bytes so an oversized upload is refused without buffering it all. */
async function body(request: Request): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > LIMIT) throw new ArtworkInputError("Artwork must be 1 MB or smaller.", 413);
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LIMIT) { await reader.cancel(); throw new ArtworkInputError("Artwork must be 1 MB or smaller.", 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

/** Upload or replace a collection's poster or wallpaper (raw JPEG or WebP body). */
export async function PUT(request: Request, context: Context) {
  return guarded(context, async (id, kind) => {
    const bytes = await body(request);
    const type = checkImage(request.headers.get("content-type"), bytes);
    const version = await saveArtwork(id, kind, type, bytes);
    return version === null ? notFound() : json({ version });
  });
}

export async function DELETE(_request: Request, context: Context) {
  return guarded(context, async (id, kind) => (await deleteArtwork(id, kind)) ? noContent() : problem(404, "artwork_not_found", "That collection has no such artwork."));
}
