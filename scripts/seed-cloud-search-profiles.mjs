import { DatabaseSync } from "node:sqlite";
import { policyConnection, policyRpc } from "../modules/settings/cloud-policy-store.ts";

const args = process.argv.slice(2);
const databaseIndex = args.indexOf("--database");
if (databaseIndex < 0 || !args[databaseIndex + 1] || args.some((arg, index) => index !== databaseIndex + 1 && !["--database", "--apply"].includes(arg))) throw new Error("Usage: node scripts/seed-cloud-search-profiles.mjs --database PATH [--apply]");
const db = new DatabaseSync(args[databaseIndex + 1], { readOnly: true });
let profiles;
try { profiles = db.prepare("SELECT id,name,quality,efficient_size AS efficientSize,version,built_in AS builtIn FROM search_profiles ORDER BY id").all().map(row => ({ ...row, builtIn: Boolean(row.builtIn) })); }
finally { db.close(); }
if (profiles.length > 100 || profiles.some(row => !/^[a-z0-9-]{1,40}$/.test(row.id) || !row.name?.trim() || !Number.isSafeInteger(row.version) || row.version < 1 || [row.quality, row.efficientSize].some(value => !Number.isInteger(value) || value < 0 || value > 100))) throw new Error("Local search profiles failed validation.");
console.log(`Validated ${profiles.length} search profiles. No credentials, assignments, retention policies or media are copied.`);
if (!args.includes("--apply")) { console.log("Dry run only. Apply before any cloud profile reads seed defaults."); }
else {
  const { client, serverId } = policyConnection();
  const existing = await client.from("novi_search_profiles").select("id").eq("server_id", serverId).limit(1);
  if (existing.error) throw new Error("Cloud profile storage is unavailable. Apply migration 008 and check deployment configuration.");
  if (existing.data.length) throw new Error("Cloud profiles already exist. Reconcile them explicitly rather than overwriting cloud settings.");
  const count = await policyRpc("novi_import_search_profiles", { p_records: profiles });
  console.log(`Initialized ${count} cloud search profiles; local records were preserved.`);
}
