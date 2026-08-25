import { CATALOG_GENRES } from "@/modules/tvdb/genres";

export function GET() {
  return Response.json({ data: CATALOG_GENRES }, { headers: { "cache-control": "public, max-age=86400" } });
}
