import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";

export async function GET(request: Request, context: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await context.params;
  if (!/^[a-f0-9-]{36}$/i.test(assetId)) return problem(400, "invalid_asset_id", "A valid local asset ID is required.");
  try {
    const upstream = await new LocalLibraryClient().asset(assetId, request.headers.get("range"));
    const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": upstream.headers.get("accept-ranges") || "bytes", "content-type": upstream.headers.get("content-type") || "application/octet-stream", "x-content-type-options": "nosniff", "x-novi-media-source": "local-library" });
    for (const name of ["content-length", "content-range", "etag", "last-modified"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) { return error instanceof LocalLibraryError ? problem(error.status, error.code, error.message) : problem(502, "local_asset_unavailable", "The local media asset is unavailable."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Local library streaming error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
