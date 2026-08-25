import { AudiobookMetadataError, OpenLibraryClient } from "@/modules/audiobooks/metadata";
import { listBookAssets } from "@/modules/audiobooks/store";

export async function GET(_request: Request, context: { params: Promise<{ bookId: string }> }) {
  const { bookId } = await context.params;
  try { const [book, assets] = await Promise.all([new OpenLibraryClient().book(bookId), listBookAssets(bookId.toUpperCase())]); return Response.json({ book, assets }, { headers: { "cache-control": "private, max-age=300" } }); }
  catch (error) { return error instanceof AudiobookMetadataError ? problem(error.status, error.code, error.message) : problem(502, "book_detail_failed", "Book details are temporarily unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Audiobook metadata error", status, detail }, { status, headers: { "content-type": "application/problem+json" } }); }
