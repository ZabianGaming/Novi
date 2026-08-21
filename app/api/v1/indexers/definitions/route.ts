import { builtInIndexerDefinitions } from "@/modules/indexers/definitions";

export function GET() {
  return Response.json({ data: builtInIndexerDefinitions }, { headers: { "cache-control": "public, max-age=3600" } });
}
