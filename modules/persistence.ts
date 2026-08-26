const initialized = new WeakMap<object, Promise<void>>();

export async function ensureNoviSchema(database: D1Database) {
  const existing = initialized.get(database as object);
  if (existing) return existing;
  const setup = database.batch([
    database.prepare("CREATE TABLE IF NOT EXISTS server_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE TABLE IF NOT EXISTS search_profiles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, quality INTEGER NOT NULL, efficient_size INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1, built_in INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE TABLE IF NOT EXISTS user_search_profiles (user_id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (profile_id) REFERENCES search_profiles(id))"),
    database.prepare("CREATE TABLE IF NOT EXISTS indexer_configurations (id TEXT PRIMARY KEY NOT NULL, definition_id TEXT NOT NULL, name TEXT NOT NULL, protocol TEXT NOT NULL, base_url TEXT NOT NULL, encrypted_api_key TEXT NOT NULL, enabled INTEGER DEFAULT 1 NOT NULL, priority INTEGER DEFAULT 25 NOT NULL, categories TEXT DEFAULT '[]' NOT NULL, allow_private_address INTEGER DEFAULT 0 NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_indexer_configurations_enabled_priority ON indexer_configurations (enabled, priority)"),
    database.prepare("CREATE TABLE IF NOT EXISTS native_indexer_settings (id TEXT PRIMARY KEY NOT NULL, enabled INTEGER DEFAULT 1 NOT NULL, priority INTEGER DEFAULT 25 NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE TABLE IF NOT EXISTS retention_policies (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, scope TEXT NOT NULL, season_number INTEGER, keep INTEGER NOT NULL, title TEXT NOT NULL, year TEXT, imdb_id TEXT, is_anime INTEGER NOT NULL DEFAULT 0, episode_map TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_policies_target ON retention_policies (tvdb_id, media_type, scope, ifnull(season_number, -1))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_retention_policies_keep ON retention_policies (keep)"),
    database.prepare("CREATE TABLE IF NOT EXISTS acquisitions (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, title TEXT NOT NULL, scope TEXT NOT NULL, query TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL, provider_id TEXT, release_title TEXT, torbox_job_id TEXT, torrent_id INTEGER, file_id INTEGER, storage_key TEXT, detail TEXT, is_anime INTEGER NOT NULL DEFAULT 0, episode_map TEXT NOT NULL DEFAULT '[]', minimum_audio_tier INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_acquisitions_state_updated ON acquisitions (state, updated_at)"),
    database.prepare("CREATE TABLE IF NOT EXISTS media_assets (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, scope TEXT NOT NULL, state TEXT NOT NULL, duration REAL, container TEXT, checksum TEXT, acquisition_id TEXT, season_number INTEGER, episode_number INTEGER, audio_tier INTEGER NOT NULL DEFAULT 0, upgrade_checked_at TEXT, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_media_assets_title_scope ON media_assets (tvdb_id, media_type, scope, state)"),
    database.prepare("CREATE TABLE IF NOT EXISTS media_files (id TEXT PRIMARY KEY NOT NULL, asset_id TEXT NOT NULL, storage_kind TEXT NOT NULL, storage_key TEXT NOT NULL, file_name TEXT NOT NULL, size INTEGER, media_type TEXT, created_at TEXT NOT NULL, FOREIGN KEY (asset_id) REFERENCES media_assets(id))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_media_files_asset ON media_files (asset_id)"),
    database.prepare("CREATE TABLE IF NOT EXISTS media_streams (id TEXT PRIMARY KEY NOT NULL, asset_id TEXT NOT NULL, stream_index INTEGER NOT NULL, codec_type TEXT NOT NULL, codec_name TEXT NOT NULL, profile TEXT, channels INTEGER, channel_layout TEXT, width INTEGER, height INTEGER, FOREIGN KEY (asset_id) REFERENCES media_assets(id))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_media_streams_asset ON media_streams (asset_id)"),
    database.prepare("CREATE TABLE IF NOT EXISTS playback_progress (user_id TEXT NOT NULL, progress_key TEXT NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, name TEXT NOT NULL, year TEXT, imdb_id TEXT, season_number INTEGER, episode_number INTEGER, episode_tvdb_id INTEGER, episode_name TEXT, image_url TEXT, playback_href TEXT, position_seconds REAL NOT NULL, duration_seconds REAL NOT NULL, completed INTEGER NOT NULL, watched_at TEXT NOT NULL, PRIMARY KEY (user_id, progress_key))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_playback_progress_user_watched ON playback_progress (user_id, watched_at DESC)"),
    database.prepare("CREATE TABLE IF NOT EXISTS audiobook_follows (user_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, followed_at TEXT NOT NULL, PRIMARY KEY (user_id, author_id))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_audiobook_follows_user ON audiobook_follows (user_id)"),
    database.prepare("CREATE TABLE IF NOT EXISTS user_watchlist (user_id TEXT NOT NULL, media_type TEXT NOT NULL, media_id TEXT NOT NULL, title TEXT NOT NULL, image_url TEXT, year TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', added_at TEXT NOT NULL, PRIMARY KEY (user_id, media_type, media_id))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_user_watchlist_user_type_added ON user_watchlist (user_id, media_type, added_at DESC)"),
    database.prepare("CREATE TABLE IF NOT EXISTS audiobook_progress (user_id TEXT NOT NULL, book_id TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, cover_url TEXT, asset_id TEXT, chapter_index INTEGER NOT NULL DEFAULT 0, position_seconds REAL NOT NULL DEFAULT 0, total_position_seconds REAL NOT NULL DEFAULT 0, duration_seconds REAL NOT NULL DEFAULT 0, playback_rate REAL NOT NULL DEFAULT 1, completed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, book_id))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_audiobook_progress_user_updated ON audiobook_progress (user_id, updated_at DESC)"),
    database.prepare("CREATE TABLE IF NOT EXISTS audiobook_bookmarks (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, book_id TEXT NOT NULL, chapter_index INTEGER NOT NULL, position_seconds REAL NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_audiobook_bookmarks_user_book ON audiobook_bookmarks (user_id, book_id)"),
    database.prepare("CREATE TABLE IF NOT EXISTS audiobook_acquisitions (id TEXT PRIMARY KEY NOT NULL, book_id TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, query TEXT NOT NULL, state TEXT NOT NULL, torbox_job_id TEXT, release_title TEXT, detail TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_audiobook_acquisitions_book_state ON audiobook_acquisitions (book_id, state)"),
    database.prepare("CREATE TABLE IF NOT EXISTS audiobook_assets (id TEXT PRIMARY KEY NOT NULL, book_id TEXT NOT NULL, acquisition_id TEXT, edition_id TEXT, file_name TEXT NOT NULL, relative_path TEXT NOT NULL, chapter_index INTEGER NOT NULL, chapter_title TEXT NOT NULL, chapters_json TEXT NOT NULL DEFAULT '[]', duration_seconds REAL, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_audiobook_assets_book_chapter ON audiobook_assets (book_id, chapter_index)"),
  ]).then(async () => {
    // Existing databases predate these columns, and CREATE TABLE IF NOT EXISTS
    // cannot add them. A duplicate-column error simply means we are up to date.
    for (const statement of ["ALTER TABLE acquisitions ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0", "ALTER TABLE acquisitions ADD COLUMN next_attempt_at TEXT", "ALTER TABLE acquisitions ADD COLUMN is_anime INTEGER NOT NULL DEFAULT 0", "ALTER TABLE acquisitions ADD COLUMN episode_map TEXT NOT NULL DEFAULT '[]'", "ALTER TABLE acquisitions ADD COLUMN minimum_audio_tier INTEGER NOT NULL DEFAULT 0", "ALTER TABLE retention_policies ADD COLUMN is_anime INTEGER NOT NULL DEFAULT 0", "ALTER TABLE retention_policies ADD COLUMN episode_map TEXT NOT NULL DEFAULT '[]'", "ALTER TABLE media_assets ADD COLUMN acquisition_id TEXT", "ALTER TABLE media_assets ADD COLUMN season_number INTEGER", "ALTER TABLE media_assets ADD COLUMN episode_number INTEGER", "ALTER TABLE media_assets ADD COLUMN audio_tier INTEGER NOT NULL DEFAULT 0", "ALTER TABLE media_assets ADD COLUMN upgrade_checked_at TEXT", "ALTER TABLE media_assets ADD COLUMN verified_at TEXT", "ALTER TABLE audiobook_assets ADD COLUMN chapters_json TEXT NOT NULL DEFAULT '[]'"]) {
      try { await database.prepare(statement).run(); } catch { /* The column already exists. */ }
    }
    // Indexes over the columns above must come after them: on a database from an
    // earlier release the column does not exist until the ALTER above runs.
    for (const statement of ["CREATE INDEX IF NOT EXISTS idx_media_assets_episode ON media_assets (tvdb_id, media_type, season_number, episode_number)"]) {
      try { await database.prepare(statement).run(); } catch { /* Index creation is best effort. */ }
    }
  });
  initialized.set(database as object, setup);
  try { await setup; } catch (error) { initialized.delete(database as object); throw error; }
}
