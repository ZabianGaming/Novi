import { AudiobookMetadataError, OpenLibraryClient } from "@/modules/audiobooks/metadata";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim() || "";
  if (query.length < 2 || query.length > 160) return problem(400, "invalid_book_query", "Enter at least two characters to search books.");
  try { return Response.json({ items: await new OpenLibraryClient().search(query) }, { headers: { "cache-control": "private, max-age=300" } }); }
  catch (error) { return handled(error); }
}
function handled(error: unknown) { return error instanceof AudiobookMetadataError ? problem(error.status, error.code, error.message) : problem(502, "book_search_failed", "Book search is temporarily unavailable."); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Audiobook metadata error", status, detail }, { status, headers: { "content-type": "application/problem+json" } }); }
