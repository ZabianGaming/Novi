import { TvdbClient, TvdbError } from "@/modules/tvdb/client";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("query")?.trim() ?? "";
  const requestedType = new URL(request.url).searchParams.get("type") ?? "all";
  if (query.length < 2 || query.length > 120) {
    return problem(400, "invalid_query", "Search queries must contain between 2 and 120 characters.");
  }

  try {
    const mediaType = requestedType === "movie" || requestedType === "series" ? requestedType : "all";
    const data = await new TvdbClient().findTitles(query, 36, mediaType);
    return Response.json({ data, attribution: "Metadata provided by TheTVDB" }, {
      headers: { "cache-control": "private, max-age=300" },
    });
  } catch (error) {
    if (error instanceof TvdbError) return problem(error.status, error.code, error.message);
    return problem(502, "tvdb_unavailable", "TheTVDB is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "Metadata provider error", status, detail }, {
    status,
    headers: { "content-type": "application/problem+json", "cache-control": "no-store" },
  });
}
