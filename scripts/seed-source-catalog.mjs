import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { upsertCloudCatalog } from "../modules/media-items/cloud-catalog.ts";

// Preserve catalogue identities required by sources that remain local in this
// phase. This copies no sources, provider URLs, media, queues or old metadata.
export function readSourceCatalogSeed(filename) {
  const database = new DatabaseSync(filename, { readOnly: true });
  try {
    const needed = `WITH RECURSIVE needed(id) AS (SELECT item_id FROM media_sources UNION SELECT i.parent_id FROM library_items i JOIN needed n ON n.id=i.id WHERE i.parent_id IS NOT NULL)`;
    const items = database.prepare(`${needed} SELECT i.* FROM library_items i JOIN needed n ON n.id=i.id ORDER BY i.id`).all();
    const missing = database.prepare("SELECT count(*) AS n FROM media_sources s LEFT JOIN library_items i ON i.id=s.item_id WHERE i.id IS NULL").get();
    if (missing.n) throw new Error("Some local sources have no catalog identity; repair registration before enabling cloud catalog.");
    const externalIds = database.prepare(`${needed} SELECT e.* FROM external_ids e JOIN needed n ON n.id=e.item_id ORDER BY e.item_id,e.provider`).all();
    return { items, externalIds };
  } finally { database.close(); }
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--database");
  if (at < 0 || !args[at + 1] || args.some((arg, i) => arg !== "--database" && arg !== "--apply" && args[i - 1] !== "--database")) throw new Error("Usage: seed-source-catalog.mjs --database PATH [--apply]");
  const { items, externalIds } = readSourceCatalogSeed(resolve(args[at + 1]));
  console.log(`Validated ${items.length} source-linked catalog items and ${externalIds.length} external IDs. Sources and metadata are excluded.`);
  if (!args.includes("--apply")) { console.log("Dry run only. Apply the catalog SQL migration before using --apply."); return; }
  // One atomic graph avoids parent-order problems and half-seeded hierarchies.
  // The SQL operation supports at most 500 items and 1000 external IDs.
  if (items.length > 500 || externalIds.length > 1000) throw new Error("Catalog seed exceeds one atomic batch. Do not enable cloud mode; migrate in parent-ordered batches separately.");
  // In case this maintenance command is repeated, keep any cloud edits intact.
  const { catalogConnection, catalogResult } = await import("../modules/media-items/cloud-catalog.ts");
  const { client, serverId } = catalogConnection();
  const present = await catalogResult(() => client.from("novi_catalog_items").select("id").eq("server_id", serverId).limit(1));
  if (present?.length) throw new Error("Cloud catalog already has records. The initial seed refuses to overwrite them.");
  await upsertCloudCatalog(items, externalIds);
  console.log("Source-linked catalog initialized in Supabase. Local source records were not changed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error instanceof Error ? error.message : "Catalog initialization failed."); process.exitCode = 1; });
