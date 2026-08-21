import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const database = getRuntimeBindings().DB;
  if (!database) return Response.json({ assets: [], state: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT a.id, a.tvdb_id AS tvdbId, a.media_type AS mediaType, a.scope, a.duration, a.container, a.created_at AS createdAt, f.file_name AS fileName, f.size, f.media_type AS contentType FROM media_assets a LEFT JOIN media_files f ON f.asset_id = a.id WHERE a.state = 'stored' ORDER BY a.updated_at DESC").all();
  return Response.json({ assets: result.results }, { headers: { "cache-control": "private, no-store" } });
}
