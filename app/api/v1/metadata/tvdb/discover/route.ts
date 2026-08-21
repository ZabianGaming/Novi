import { TvdbClient, TvdbError } from "@/modules/tvdb/client";

export async function GET() {
  try { return Response.json(await new TvdbClient().discover(), { headers: { "cache-control": "private, max-age=900" } }); }
  catch (error) { if (error instanceof TvdbError) return problem(error.status, error.code, error.message); return problem(502, "tvdb_unavailable", "TheTVDB is currently unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Catalog discovery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
