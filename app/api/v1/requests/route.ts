import { ArrClient, ArrClientError } from "@/modules/arr/client";
import type { ArrKind } from "@/modules/arr/config";

export async function POST(request: Request) {
  let input: unknown;
  try { input = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  if (!input || typeof input !== "object") return problem(400, "invalid_request", "Request details are required.");
  const { mediaType, externalId } = input as Record<string, unknown>;
  if (mediaType !== "series" && mediaType !== "movie") return problem(400, "invalid_media_type", "Media type must be series or movie.");
  const parsedId = typeof externalId === "number" ? externalId : Number(externalId);
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0) return problem(400, "invalid_external_id", `Enter a valid ${mediaType === "series" ? "TVDB" : "TMDB"} ID.`);
  const provider: ArrKind = mediaType === "series" ? "sonarr" : "radarr";
  try {
    const result = await new ArrClient().request(provider, parsedId);
    return Response.json(result, { status: result.state === "requested" ? 201 : 200, headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ArrClientError) return problem(error.status, error.code, error.message);
    return problem(502, "request_provider_unavailable", "The request provider is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "Content request error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } });
}
