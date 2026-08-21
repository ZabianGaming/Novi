const initialized = new WeakMap<object, Promise<void>>();

export async function ensureNoviSchema(database: D1Database) {
  const existing = initialized.get(database as object);
  if (existing) return existing;
  const setup = database.batch([
    database.prepare("CREATE TABLE IF NOT EXISTS indexer_configurations (id TEXT PRIMARY KEY NOT NULL, definition_id TEXT NOT NULL, name TEXT NOT NULL, protocol TEXT NOT NULL, base_url TEXT NOT NULL, encrypted_api_key TEXT NOT NULL, enabled INTEGER DEFAULT 1 NOT NULL, priority INTEGER DEFAULT 25 NOT NULL, categories TEXT DEFAULT '[]' NOT NULL, allow_private_address INTEGER DEFAULT 0 NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_indexer_configurations_enabled_priority ON indexer_configurations (enabled, priority)"),
    database.prepare("CREATE TABLE IF NOT EXISTS native_indexer_settings (id TEXT PRIMARY KEY NOT NULL, enabled INTEGER DEFAULT 1 NOT NULL, priority INTEGER DEFAULT 25 NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE TABLE IF NOT EXISTS acquisitions (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, title TEXT NOT NULL, scope TEXT NOT NULL, query TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL, provider_id TEXT, release_title TEXT, torbox_job_id TEXT, torrent_id INTEGER, file_id INTEGER, storage_key TEXT, detail TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_acquisitions_state_updated ON acquisitions (state, updated_at)"),
  ]).then(() => undefined);
  initialized.set(database as object, setup);
  try { await setup; } catch (error) { initialized.delete(database as object); throw error; }
}
