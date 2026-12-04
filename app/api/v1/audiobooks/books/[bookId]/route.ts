import { AudiobookMetadataError, OpenLibraryClient } from "@/modules/audiobooks/metadata";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Audiobook metadata error");

export async function GET(_request: Request, context: { params: Promise<{ bookId: string }> }) {
  const { bookId } = await context.params;
  try { const book = await new OpenLibraryClient().book(bookId); return Response.json({ book }, { headers: { "cache-control": "private, max-age=300" } }); }
  catch (error) { return error instanceof AudiobookMetadataError ? problem(error.status, error.code, error.message) : problem(502, "book_detail_failed", "Book details are temporarily unavailable."); }
}
