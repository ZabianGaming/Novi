import { DatabaseSync } from "node:sqlite";
import { catalogConnection, catalogResult, upsertCloudCatalog } from "../modules/media-items/cloud-catalog.ts";
import { parseSeedArguments, runMain } from "./lib/seed-cli.mjs";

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
  const { database, apply } = parseSeedArguments(process.argv, "Usage: seed-source-catalog.mjs --database PATH [--apply]");
  const { items, externalIds } = readSourceCatalogSeed(database);
  console.log(`Validated ${items.length} source-linked catalog items and ${externalIds.length} external IDs. Sources and metadata are excluded.`);
  if (!apply) { console.log("Dry run only. Apply the catalog SQL migration before using --apply."); return; }
  // One atomic graph avoids parent-order problems and half-seeded hierarchies.
  // The SQL operation supports at most 500 items and 1000 external IDs.
  if (items.length > 500 || externalIds.length > 1000) throw new Error("Catalog seed exceeds one atomic batch. Do not enable cloud mode; migrate in parent-ordered batches separately.");
  // In case this maintenance command is repeated, keep any cloud edits intact.
  const { client, serverId } = catalogConnection();
  const present = await catalogResult(() => client.from("novi_catalog_items").select("id").eq("server_id", serverId).limit(1));
  if (present?.length) throw new Error("Cloud catalog already has records. The initial seed refuses to overwrite them.");
  await upsertCloudCatalog(items, externalIds);
  console.log("Source-linked catalog initialized in Supabase. Local source records were not changed.");
}

runMain(import.meta.url, main, "Catalog initialization failed.");
