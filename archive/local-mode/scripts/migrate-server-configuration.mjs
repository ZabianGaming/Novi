import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createDecipheriv, createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection, migratableConfigurationKey } from "../modules/settings/server-configuration.ts";

/** Read-only local export; credentials are never printed or written to a file. */
export function readConfigurationForMigration(filename, encryptionKey) {
  if (!encryptionKey?.trim()) throw new Error("Set the original NOVI_CONFIG_ENCRYPTION_KEY before migrating settings.");
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    const rows = db.prepare("SELECT key,value,updated_at FROM server_settings ORDER BY key").all().filter((row) => migratableConfigurationKey(row.key));
    for (const row of rows) {
      if (row.value.length > 16384 || !Number.isFinite(Date.parse(row.updated_at))) throw new Error("A local configuration record is invalid; migration stopped.");
      if (!row.key.startsWith("runtime.")) continue;
      // Verify the deployment key can decrypt every credential before copying
      // ciphertext. A wrong key must never result in an unusable cloud cutover.
      try {
        const parts = row.value.split(".");
        if (parts.length !== 2) throw new Error();
        const iv = Buffer.from(parts[0], "base64");
        const payload = Buffer.from(parts[1], "base64");
        const decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(encryptionKey.trim()).digest(), iv);
        decipher.setAuthTag(payload.subarray(-16));
        decipher.update(payload.subarray(0, -16));
        decipher.final();
      } catch { throw new Error("A local credential cannot be decrypted with NOVI_CONFIG_ENCRYPTION_KEY; nothing was uploaded."); }
    }
    if (rows.length > 100) throw new Error("More than 100 settings found; migration stopped without uploading.");
    return rows;
  } finally { db.close(); }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg, i) => arg !== "--apply" && arg !== "--database" && args[i - 1] !== "--database") || (args.includes("--database") && !args[args.indexOf("--database") + 1])) throw new Error("Usage: migrate-server-configuration.mjs [--database PATH] [--apply]");
  const at = args.indexOf("--database");
  const filename = resolve(at < 0 ? resolve(process.env.NOVI_DATA_ROOT || ".novi", "novi.sqlite3") : args[at + 1]);
  const rows = readConfigurationForMigration(filename, process.env.NOVI_CONFIG_ENCRYPTION_KEY);
  console.log(`Validated ${rows.length} eligible settings. Bootstrap credentials, machine identity and catalog records are excluded.`);
  if (!args.includes("--apply")) { console.log("Dry run only. Add --apply after applying the Supabase SQL migration and setting deployment bootstrap values."); return; }
  const { url, secret, serverId } = cloudConfigurationConnection();
  const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.rpc("novi_import_server_configuration", { p_server_id: serverId, p_records: rows });
  if (error) throw new Error("Supabase import failed. Check the server configuration migration and deployment credentials. Local data was preserved.");
  console.log(`Imported ${data} settings; existing cloud records were preserved. Local data was preserved. Enable NOVI_CONFIGURATION_STORE=supabase only after verifying deployment bootstrap values.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : "Settings migration failed."); process.exitCode = 1; });
}
