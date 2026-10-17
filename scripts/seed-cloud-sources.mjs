import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { catalogConnection, catalogResult } from "../modules/media-items/cloud-catalog.ts";

export function readSourceSeed(filename) {
  const database = new DatabaseSync(filename, { readOnly: true });
  try {
    const sources = database.prepare("SELECT * FROM media_sources WHERE provider_key NOT LIKE 'cloud-identity:%' ORDER BY id").all().map((row) => ({ ...row, seekable: Boolean(row.seekable), requires_opening: Boolean(row.requires_opening), supports_range: Boolean(row.supports_range), available: Boolean(row.available) }));
    const legacy = database.prepare("SELECT * FROM media_streams ORDER BY stream_index,id").all();
    const streams = [];
    for (const source of sources) {
      for (const row of legacy.filter((stream) => stream.source_id === source.id || (source.provider === "local" && stream.asset_id === source.provider_key))) {
        const { asset_id: _asset, ...stream } = row;
        void _asset;
        streams.push({ ...stream, source_id: source.id, disposition_default: Boolean(row.disposition_default), disposition_forced: Boolean(row.disposition_forced), disposition_hearing_impaired: Boolean(row.disposition_hearing_impaired), is_attachment: Boolean(row.is_attachment) });
      }
    }
    return { sources, streams };
  } finally { database.close(); }
}

async function main() {
  const args = process.argv.slice(2); const at = args.indexOf("--database");
  if (at < 0 || !args[at + 1] || args.some((arg, i) => arg !== "--database" && arg !== "--apply" && args[i - 1] !== "--database")) throw new Error("Usage: seed-cloud-sources.mjs --database PATH [--apply]");
  const { sources, streams } = readSourceSeed(resolve(args[at + 1]));
  console.log(`Validated ${sources.length} source records and ${streams.length} stream facts. No media files, sessions or queue history are copied.`);
  if (!args.includes("--apply")) { console.log("Dry run only. Apply the source SQL migration before using --apply."); return; }
  const { client, serverId } = catalogConnection();
  const existing = await catalogResult(() => client.from("novi_media_sources").select("id").eq("server_id", serverId).limit(1));
  if (existing?.length) throw new Error("Cloud sources already exist; initial seed refuses to overwrite them.");
  await catalogResult(() => client.rpc("novi_upsert_sources", { p_server_id: serverId, p_sources: sources, p_streams: streams }));
  console.log("Initialized source records and stream facts in Supabase. Local records and media were preserved.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error instanceof Error ? error.message : "Source initialization failed."); process.exitCode = 1; });
