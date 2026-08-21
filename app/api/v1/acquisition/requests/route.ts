import { AcquisitionError, startLibraryRequest, type AcquisitionInput } from "@/modules/acquisition/service";
import { IndexerClientError } from "@/modules/indexers/client";
import { TorBoxClientError } from "@/modules/torbox/client";

export async function POST(request: Request) {
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const title = typeof item.title === "string" ? item.title.trim() : ""; const query = typeof item.query === "string" ? item.query.trim() : title;
  if (!Number.isSafeInteger(item.tvdbId) || (item.mediaType !== "series" && item.mediaType !== "movie") || title.length < 1 || title.length > 240 || query.length < 2 || query.length > 240) return problem(400, "invalid_acquisition", "The library request is invalid.");
  const input: AcquisitionInput = { tvdbId: item.tvdbId as number, mediaType: item.mediaType, title, year: typeof item.year === "string" ? item.year : null, imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null, season: Number.isSafeInteger(item.season) ? item.season as number : null, episode: Number.isSafeInteger(item.episode) ? item.episode as number : null, scope: typeof item.scope === "string" ? item.scope.slice(0, 80) : "title", query };
  try { return Response.json(await startLibraryRequest(input), { status: 202, headers: { "cache-control": "no-store" } }); }
  catch (error) { if (error instanceof AcquisitionError || error instanceof IndexerClientError || error instanceof TorBoxClientError) return problem(error.status, error.code, error.message); return problem(502, "library_acquisition_failed", "Novi could not start the library acquisition."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library acquisition error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
