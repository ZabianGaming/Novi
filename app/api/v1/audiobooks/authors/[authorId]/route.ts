import { AudiobookMetadataError, OpenLibraryClient } from "@/modules/audiobooks/metadata";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Author metadata error");

export async function GET(_request: Request, context: { params: Promise<{ authorId: string }> }) { const { authorId } = await context.params; try { return Response.json({ author: await new OpenLibraryClient().author(authorId) }, { headers: { "cache-control": "private, max-age=900" } }); } catch (error) { return error instanceof AudiobookMetadataError ? problem(error.status, error.code, error.message) : problem(502, "author_detail_failed", "Author details are temporarily unavailable."); } }
