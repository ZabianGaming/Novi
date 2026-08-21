import { getIndexerDefinitions } from "@/modules/indexers/definitions";

export function GET() {
  return Response.json({ data: getIndexerDefinitions() }, { headers: { "cache-control": "public, max-age=3600" } });
}
