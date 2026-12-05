const initialized = new WeakMap<object, Promise<void>>();

type Migration = { id: string; statements(database: D1Database): Promise<D1PreparedStatement[]> };

const BASE_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS novi_schema_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS server_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS search_profiles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, quality INTEGER NOT NULL, efficient_size INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1, built_in INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS user_search_profiles (user_id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (profile_id) REFERENCES search_profiles(id))",
  "CREATE TABLE IF NOT EXISTS indexer_configurations (id TEXT PRIMARY KEY NOT NULL, definition_id TEXT NOT NULL, name TEXT NOT NULL, protocol TEXT NOT NULL, base_url TEXT NOT NULL, encrypted_api_key TEXT NOT NULL, enabled INTEGER DEFAULT 1 NOT NULL, priority INTEGER DEFAULT 25 NOT NULL, categories TEXT DEFAULT '[]' NOT NULL, allow_private_address INTEGER DEFAULT 0 NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_indexer_configurations_enabled_priority ON indexer_configurations (enabled, priority)",
  "CREATE TABLE IF NOT EXISTS native_indexer_settings (id TEXT PRIMARY KEY NOT NULL, enabled INTEGER DEFAULT 1 NOT NULL, priority INTEGER DEFAULT 25 NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS retention_policies (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, scope TEXT NOT NULL, season_number INTEGER, keep INTEGER NOT NULL, title TEXT NOT NULL, year TEXT, imdb_id TEXT, is_anime INTEGER NOT NULL DEFAULT 0, episode_map TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_policies_target ON retention_policies (tvdb_id, media_type, scope, ifnull(season_number, -1))",
  "CREATE INDEX IF NOT EXISTS idx_retention_policies_keep ON retention_policies (keep)",
  "CREATE TABLE IF NOT EXISTS acquisitions (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, title TEXT NOT NULL, scope TEXT NOT NULL, query TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL, provider_id TEXT, release_title TEXT, torbox_job_id TEXT, torrent_id INTEGER, file_id INTEGER, storage_key TEXT, detail TEXT, is_anime INTEGER NOT NULL DEFAULT 0, episode_map TEXT NOT NULL DEFAULT '[]', minimum_audio_tier INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_acquisitions_state_updated ON acquisitions (state, updated_at)",
  "CREATE TABLE IF NOT EXISTS media_assets (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, scope TEXT NOT NULL, state TEXT NOT NULL, duration REAL, container TEXT, checksum TEXT, acquisition_id TEXT, season_number INTEGER, episode_number INTEGER, audio_tier INTEGER NOT NULL DEFAULT 0, upgrade_checked_at TEXT, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_media_assets_title_scope ON media_assets (tvdb_id, media_type, scope, state)",
  "CREATE TABLE IF NOT EXISTS media_files (id TEXT PRIMARY KEY NOT NULL, asset_id TEXT NOT NULL, storage_kind TEXT NOT NULL, storage_key TEXT NOT NULL, file_name TEXT NOT NULL, size INTEGER, media_type TEXT, created_at TEXT NOT NULL, FOREIGN KEY (asset_id) REFERENCES media_assets(id))",
  "CREATE INDEX IF NOT EXISTS idx_media_files_asset ON media_files (asset_id)",
  "CREATE TABLE IF NOT EXISTS media_streams (id TEXT PRIMARY KEY NOT NULL, asset_id TEXT NOT NULL, stream_index INTEGER NOT NULL, codec_type TEXT NOT NULL, codec_name TEXT NOT NULL, profile TEXT, level INTEGER, bit_rate INTEGER, sample_rate INTEGER, channels INTEGER, channel_layout TEXT, width INTEGER, height INTEGER, pixel_format TEXT, frame_rate REAL, color_transfer TEXT, language TEXT, title TEXT, disposition_default INTEGER NOT NULL DEFAULT 0, disposition_forced INTEGER NOT NULL DEFAULT 0, disposition_hearing_impaired INTEGER NOT NULL DEFAULT 0, FOREIGN KEY (asset_id) REFERENCES media_assets(id))",
  "CREATE INDEX IF NOT EXISTS idx_media_streams_asset ON media_streams (asset_id)",
  "CREATE TABLE IF NOT EXISTS playback_progress (user_id TEXT NOT NULL, progress_key TEXT NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, name TEXT NOT NULL, year TEXT, imdb_id TEXT, season_number INTEGER, episode_number INTEGER, episode_tvdb_id INTEGER, episode_name TEXT, image_url TEXT, playback_href TEXT, position_seconds REAL NOT NULL, duration_seconds REAL NOT NULL, completed INTEGER NOT NULL, watched_at TEXT NOT NULL, PRIMARY KEY (user_id, progress_key))",
  "CREATE INDEX IF NOT EXISTS idx_playback_progress_user_watched ON playback_progress (user_id, watched_at DESC)",
  "CREATE TABLE IF NOT EXISTS audiobook_follows (user_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, followed_at TEXT NOT NULL, PRIMARY KEY (user_id, author_id))",
  "CREATE INDEX IF NOT EXISTS idx_audiobook_follows_user ON audiobook_follows (user_id)",
  "CREATE TABLE IF NOT EXISTS user_watchlist (user_id TEXT NOT NULL, media_type TEXT NOT NULL, media_id TEXT NOT NULL, title TEXT NOT NULL, image_url TEXT, year TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', added_at TEXT NOT NULL, PRIMARY KEY (user_id, media_type, media_id))",
  "CREATE INDEX IF NOT EXISTS idx_user_watchlist_user_type_added ON user_watchlist (user_id, media_type, added_at DESC)",
  "CREATE TABLE IF NOT EXISTS audiobook_progress (user_id TEXT NOT NULL, book_id TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, cover_url TEXT, asset_id TEXT, chapter_index INTEGER NOT NULL DEFAULT 0, position_seconds REAL NOT NULL DEFAULT 0, total_position_seconds REAL NOT NULL DEFAULT 0, duration_seconds REAL NOT NULL DEFAULT 0, playback_rate REAL NOT NULL DEFAULT 1, completed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, book_id))",
  "CREATE INDEX IF NOT EXISTS idx_audiobook_progress_user_updated ON audiobook_progress (user_id, updated_at DESC)",
  "CREATE TABLE IF NOT EXISTS audiobook_bookmarks (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, book_id TEXT NOT NULL, chapter_index INTEGER NOT NULL, position_seconds REAL NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audiobook_bookmarks_user_book ON audiobook_bookmarks (user_id, book_id)",
  "CREATE TABLE IF NOT EXISTS audiobook_acquisitions (id TEXT PRIMARY KEY NOT NULL, book_id TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, query TEXT NOT NULL, state TEXT NOT NULL, torbox_job_id TEXT, release_title TEXT, detail TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audiobook_acquisitions_book_state ON audiobook_acquisitions (book_id, state)",
  "CREATE TABLE IF NOT EXISTS audiobook_assets (id TEXT PRIMARY KEY NOT NULL, book_id TEXT NOT NULL, acquisition_id TEXT, edition_id TEXT, file_name TEXT NOT NULL, relative_path TEXT NOT NULL, chapter_index INTEGER NOT NULL, chapter_title TEXT NOT NULL, chapters_json TEXT NOT NULL DEFAULT '[]', duration_seconds REAL, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audiobook_assets_book_chapter ON audiobook_assets (book_id, chapter_index)",
];

const ARCHITECTURE_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS library_items (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, parent_id TEXT, preferred_title TEXT NOT NULL, sort_title TEXT NOT NULL, year INTEGER, index_number INTEGER, parent_index_number INTEGER, runtime_seconds REAL, state TEXT NOT NULL, metadata_revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_library_items_parent_kind_index ON library_items (parent_id, kind, index_number)",
  "CREATE INDEX IF NOT EXISTS idx_library_items_kind_sort ON library_items (kind, sort_title)",
  "CREATE INDEX IF NOT EXISTS idx_library_items_state_updated ON library_items (state, updated_at)",
  "CREATE TABLE IF NOT EXISTS external_ids (item_id TEXT NOT NULL, provider TEXT NOT NULL, external_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (item_id, provider), FOREIGN KEY (item_id) REFERENCES library_items(id))",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_external_ids_provider_id ON external_ids (provider, external_id)",
  "CREATE TABLE IF NOT EXISTS media_sources (id TEXT PRIMARY KEY NOT NULL, item_id TEXT NOT NULL, provider TEXT NOT NULL, provider_key TEXT NOT NULL, protocol TEXT NOT NULL, display_name TEXT NOT NULL, container TEXT, size INTEGER, duration_seconds REAL, overall_bit_rate INTEGER, seekable INTEGER NOT NULL DEFAULT 1, requires_opening INTEGER NOT NULL DEFAULT 0, supports_range INTEGER NOT NULL DEFAULT 1, available INTEGER NOT NULL DEFAULT 1, fingerprint TEXT NOT NULL, probe_version INTEGER NOT NULL DEFAULT 1, last_probed_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (item_id) REFERENCES library_items(id))",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_media_sources_provider_key ON media_sources (provider, provider_key)",
  "CREATE INDEX IF NOT EXISTS idx_media_sources_item_available ON media_sources (item_id, available)",
  "CREATE INDEX IF NOT EXISTS idx_media_sources_fingerprint_probe ON media_sources (fingerprint, probe_version)",
  "CREATE TABLE IF NOT EXISTS metadata_values (item_id TEXT NOT NULL, field TEXT NOT NULL, language TEXT NOT NULL, value_json TEXT NOT NULL, provider TEXT NOT NULL, confidence REAL NOT NULL DEFAULT 1, provider_revision TEXT, fetched_at TEXT NOT NULL, selected INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (item_id, field, language, provider), FOREIGN KEY (item_id) REFERENCES library_items(id))",
  "CREATE INDEX IF NOT EXISTS idx_metadata_values_item_selected ON metadata_values (item_id, selected)",
  "CREATE TABLE IF NOT EXISTS devices (id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, client TEXT NOT NULL, client_version TEXT NOT NULL, platform TEXT, profile_json TEXT NOT NULL, profile_version INTEGER NOT NULL DEFAULT 1, capability_hash TEXT, last_seen_at TEXT NOT NULL, last_lan_seen_at TEXT, last_public_seen_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, id))",
  "CREATE INDEX IF NOT EXISTS idx_devices_id ON devices (id)",
  "CREATE INDEX IF NOT EXISTS idx_devices_user_seen ON devices (user_id, last_seen_at DESC)",
  "CREATE TABLE IF NOT EXISTS playback_sessions (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, device_id TEXT NOT NULL, item_id TEXT NOT NULL, source_id TEXT NOT NULL, plan_json TEXT NOT NULL, plan_signature TEXT NOT NULL, source_handle_id TEXT, transcode_job_id TEXT, token_revision INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL, position_seconds REAL NOT NULL DEFAULT 0, client_sequence INTEGER NOT NULL DEFAULT 0, failure_code TEXT, last_heartbeat_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, ended_at TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_playback_sessions_user_state_updated ON playback_sessions (user_id, state, updated_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_playback_sessions_transcode_state ON playback_sessions (transcode_job_id, state)",
  "CREATE INDEX IF NOT EXISTS idx_playback_sessions_heartbeat_state ON playback_sessions (last_heartbeat_at, state)",
  "CREATE TABLE IF NOT EXISTS transcode_jobs (id TEXT PRIMARY KEY NOT NULL, worker_job_id TEXT, plan_signature TEXT NOT NULL UNIQUE, source_id TEXT NOT NULL, state TEXT NOT NULL, weight INTEGER NOT NULL DEFAULT 1, plan_json TEXT NOT NULL, artifact_prefix TEXT, diagnostic TEXT, worker_heartbeat_at TEXT, started_at TEXT, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_transcode_jobs_state_updated ON transcode_jobs (state, updated_at)",
  "CREATE TABLE IF NOT EXISTS transcode_subscriptions (job_id TEXT NOT NULL, session_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, released_at TEXT, PRIMARY KEY (job_id, session_id), FOREIGN KEY (job_id) REFERENCES transcode_jobs(id), FOREIGN KEY (session_id) REFERENCES playback_sessions(id))",
  "CREATE INDEX IF NOT EXISTS idx_transcode_subscriptions_active ON transcode_subscriptions (job_id, released_at)",
  "CREATE TABLE IF NOT EXISTS task_definitions (task_key TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, default_trigger_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, max_runtime_seconds INTEGER NOT NULL, max_attempts INTEGER NOT NULL, concurrency_group TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS task_history (id TEXT PRIMARY KEY NOT NULL, job_run_id TEXT NOT NULL, task_key TEXT NOT NULL, status TEXT NOT NULL, trigger TEXT NOT NULL, started_at TEXT, ended_at TEXT, duration_ms INTEGER, detail TEXT, error_code TEXT, error_stack TEXT, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_task_history_key_started ON task_history (task_key, started_at DESC)",
  "CREATE TABLE IF NOT EXISTS event_outbox (id TEXT PRIMARY KEY NOT NULL, event_type TEXT NOT NULL, event_version INTEGER NOT NULL, aggregate_type TEXT NOT NULL, aggregate_id TEXT NOT NULL, actor_user_id TEXT, audience TEXT NOT NULL DEFAULT 'system', audience_user_id TEXT, correlation_id TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL, published_at TEXT, dead_lettered_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, last_error TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_event_outbox_delivery ON event_outbox (published_at, next_attempt_at, created_at)",
  "CREATE INDEX IF NOT EXISTS idx_event_outbox_aggregate ON event_outbox (aggregate_type, aggregate_id, created_at)",
  "CREATE TABLE IF NOT EXISTS event_consumers (consumer TEXT NOT NULL, event_id TEXT NOT NULL, processed_at TEXT NOT NULL, PRIMARY KEY (consumer, event_id))",
  "CREATE TABLE IF NOT EXISTS activity_log (id TEXT PRIMARY KEY NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL, event_type TEXT NOT NULL, user_id TEXT, device_id TEXT, item_id TEXT, session_id TEXT, task_run_id TEXT, message TEXT NOT NULL, detail_json TEXT, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_activity_log_created ON activity_log (created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_activity_log_category_created ON activity_log (category, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_activity_log_severity_created ON activity_log (severity, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS trickplay_sets (id TEXT PRIMARY KEY NOT NULL, source_id TEXT NOT NULL, source_fingerprint TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, interval_seconds INTEGER NOT NULL, tile_columns INTEGER NOT NULL, tile_rows INTEGER NOT NULL, image_count INTEGER NOT NULL, artifact_prefix TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_trickplay_source_fingerprint_width ON trickplay_sets (source_id, source_fingerprint, width)",
  "CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY NOT NULL, format_version INTEGER NOT NULL, state TEXT NOT NULL, checksum TEXT NOT NULL, size_bytes INTEGER NOT NULL, reason TEXT NOT NULL, payload_json TEXT NOT NULL, verified_at TEXT, restored_at TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_backups_created ON backups (created_at DESC)",
];

const LEGACY_COLUMNS: Record<string, Record<string, string>> = {
  acquisitions: { attempts: "INTEGER NOT NULL DEFAULT 0", next_attempt_at: "TEXT", is_anime: "INTEGER NOT NULL DEFAULT 0", episode_map: "TEXT NOT NULL DEFAULT '[]'", minimum_audio_tier: "INTEGER NOT NULL DEFAULT 0" },
  retention_policies: { is_anime: "INTEGER NOT NULL DEFAULT 0", episode_map: "TEXT NOT NULL DEFAULT '[]'" },
  media_assets: { acquisition_id: "TEXT", season_number: "INTEGER", episode_number: "INTEGER", audio_tier: "INTEGER NOT NULL DEFAULT 0", upgrade_checked_at: "TEXT", verified_at: "TEXT" },
  audiobook_assets: { chapters_json: "TEXT NOT NULL DEFAULT '[]'" },
};

const MEDIA_STREAM_COLUMNS: Record<string, string> = {
  level: "INTEGER", bit_rate: "INTEGER", sample_rate: "INTEGER", pixel_format: "TEXT", frame_rate: "REAL", color_transfer: "TEXT", language: "TEXT", title: "TEXT",
  disposition_default: "INTEGER NOT NULL DEFAULT 0", disposition_forced: "INTEGER NOT NULL DEFAULT 0", disposition_hearing_impaired: "INTEGER NOT NULL DEFAULT 0",
};

const CANONICAL_RELATIONSHIP_COLUMNS: Record<string, Record<string, string>> = {
  media_files: { source_id: "TEXT", root_key: "TEXT", relative_path: "TEXT", modified_ms: "REAL", inode_or_file_id: "TEXT" },
  media_streams: { source_id: "TEXT", bit_depth: "INTEGER", color_primaries: "TEXT", color_space: "TEXT", chroma_location: "TEXT", field_order: "TEXT", sample_aspect_ratio: "TEXT", codec_tag: "TEXT", is_attachment: "INTEGER NOT NULL DEFAULT 0", raw_disposition_json: "TEXT" },
  job_runs: { cancel_requested_at: "TEXT", worker_id: "TEXT", deadline_at: "TEXT", result_json: "TEXT", parent_run_id: "TEXT", error_code: "TEXT" },
  library_files: { source_id: "TEXT", missing_since: "TEXT", inode_or_file_id: "TEXT" },
};

const MIGRATIONS: Migration[] = [
  { id: "20261006_user_playlists", statements: async (database) => [
    database.prepare("CREATE TABLE IF NOT EXISTS user_playlists (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_user_playlists_user_updated ON user_playlists (user_id, updated_at DESC)"),
    database.prepare("CREATE TABLE IF NOT EXISTS user_playlist_items (playlist_id TEXT NOT NULL, media_type TEXT NOT NULL, media_id TEXT NOT NULL, title TEXT NOT NULL, image_url TEXT, year TEXT, overview TEXT, added_at TEXT NOT NULL, PRIMARY KEY (playlist_id, media_type, media_id), FOREIGN KEY (playlist_id) REFERENCES user_playlists(id) ON DELETE CASCADE)"),
  ] },
  { id: "20261016_public_playlists", statements: (database) => missingColumnStatements(database, { user_playlists: { is_public: "INTEGER NOT NULL DEFAULT 0" } }) },
  { id: "20260825_legacy_columns", statements: (database) => missingColumnStatements(database, LEGACY_COLUMNS) },
  { id: "20260826_media_capabilities", statements: (database) => missingColumnStatements(database, { media_streams: MEDIA_STREAM_COLUMNS }) },
  { id: "20260826_durable_jobs", statements: async (database) => [
    database.prepare("CREATE TABLE IF NOT EXISTS job_runs (id TEXT PRIMARY KEY NOT NULL, task_key TEXT NOT NULL, idempotency_key TEXT NOT NULL, claim_token TEXT, state TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, available_at TEXT NOT NULL, started_at TEXT, completed_at TEXT, heartbeat_at TEXT, detail TEXT, payload_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_job_runs_idempotency ON job_runs (task_key, idempotency_key)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_job_runs_ready ON job_runs (state, available_at, created_at)"),
  ] },
  { id: "20260826_durable_job_claims", statements: (database) => missingColumnStatements(database, { job_runs: { claim_token: "TEXT" } }) },
  { id: "20260826_library_inventory", statements: async (database) => [
    database.prepare("CREATE TABLE IF NOT EXISTS library_files (root_key TEXT NOT NULL, relative_path TEXT NOT NULL, size INTEGER NOT NULL, modified_ms REAL NOT NULL, scan_generation TEXT NOT NULL, probe_json TEXT, probe_version INTEGER NOT NULL DEFAULT 1, last_error TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (root_key, relative_path))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_library_files_generation ON library_files (root_key, scan_generation)"),
  ] },
  { id: "20260826_jellyfin_architecture_relationships", statements: (database) => missingColumnStatements(database, CANONICAL_RELATIONSHIP_COLUMNS) },
  { id: "20260826_device_identity_scope", statements: async (database) => [
    database.prepare("DROP INDEX IF EXISTS idx_devices_id"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_devices_id ON devices (id)"),
  ] },
  { id: "20260826_device_connection_observations", statements: (database) => missingColumnStatements(database, { devices: { platform: "TEXT", capability_hash: "TEXT", last_lan_seen_at: "TEXT", last_public_seen_at: "TEXT", revoked_at: "TEXT" } }) },
  { id: "20260826_playback_runtime_resources", statements: (database) => missingColumnStatements(database, { playback_sessions: { source_handle_id: "TEXT", token_revision: "INTEGER NOT NULL DEFAULT 1" } }) },
  { id: "20260826_event_audience_delivery", statements: (database) => missingColumnStatements(database, { event_outbox: { audience: "TEXT NOT NULL DEFAULT 'system'", audience_user_id: "TEXT", dead_lettered_at: "TEXT" } }) },
  { id: "20260826_durable_transcodes", statements: async (database) => [
    database.prepare("CREATE TABLE IF NOT EXISTS transcode_jobs (id TEXT PRIMARY KEY NOT NULL, worker_job_id TEXT, plan_signature TEXT NOT NULL UNIQUE, source_id TEXT NOT NULL, state TEXT NOT NULL, weight INTEGER NOT NULL DEFAULT 1, plan_json TEXT NOT NULL, artifact_prefix TEXT, diagnostic TEXT, worker_heartbeat_at TEXT, started_at TEXT, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_transcode_jobs_state_updated ON transcode_jobs (state, updated_at)"),
    database.prepare("CREATE TABLE IF NOT EXISTS transcode_subscriptions (job_id TEXT NOT NULL, session_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, released_at TEXT, PRIMARY KEY (job_id, session_id), FOREIGN KEY (job_id) REFERENCES transcode_jobs(id), FOREIGN KEY (session_id) REFERENCES playback_sessions(id))"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_transcode_subscriptions_active ON transcode_subscriptions (job_id, released_at)"),
  ] },
  { id: "20260826_transcode_worker_identity", statements: (database) => missingColumnStatements(database, { transcode_jobs: { worker_job_id: "TEXT" } }) },
  { id: "20260826_verified_backups", statements: async (database) => [
    database.prepare("CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY NOT NULL, format_version INTEGER NOT NULL, state TEXT NOT NULL, checksum TEXT NOT NULL, size_bytes INTEGER NOT NULL, reason TEXT NOT NULL, payload_json TEXT NOT NULL, verified_at TEXT, restored_at TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_backups_created ON backups (created_at DESC)"),
  ] },
  { id: "20261017_cloud_backup_payloads", statements: async (database) => [
    database.prepare("CREATE TABLE IF NOT EXISTS backup_storage_identity (server_id TEXT PRIMARY KEY NOT NULL, storage_id TEXT NOT NULL)"),
    database.prepare("CREATE TABLE IF NOT EXISTS backup_payloads (server_id TEXT NOT NULL, id TEXT NOT NULL, storage_id TEXT NOT NULL, payload_json TEXT NOT NULL, PRIMARY KEY(server_id,id))"),
  ] },
];

export async function ensureNoviSchema(database: D1Database) {
  const existing = initialized.get(database as object);
  if (existing) return existing;
  const setup = initialize(database);
  initialized.set(database as object, setup);
  try { await setup; } catch (error) { initialized.delete(database as object); throw error; }
}

async function initialize(database: D1Database) {
  await database.batch([...BASE_SCHEMA, ...ARCHITECTURE_SCHEMA].map((sql) => database.prepare(sql)));
  const applied = new Set((await database.prepare("SELECT id FROM novi_schema_migrations").all<{ id: string }>()).results.map((row) => row.id));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    const statements = await migration.statements(database);
    statements.push(database.prepare("INSERT INTO novi_schema_migrations (id, applied_at) VALUES (?, ?)").bind(migration.id, new Date().toISOString()));
    await database.batch(statements);
  }
  await database.batch([database.prepare("CREATE INDEX IF NOT EXISTS idx_media_assets_episode ON media_assets (tvdb_id, media_type, season_number, episode_number)")]);
}

async function missingColumnStatements(database: D1Database, definitions: Record<string, Record<string, string>>) {
  const statements: D1PreparedStatement[] = [];
  for (const [table, columns] of Object.entries(definitions)) {
    if (!/^[a-z_]+$/.test(table)) throw new Error(`Unsafe migration table: ${table}`);
    const existing = new Set((await database.prepare(`PRAGMA table_info('${table}')`).all<{ name: string }>()).results.map((row) => row.name));
    for (const [column, definition] of Object.entries(columns)) {
      if (!existing.has(column)) statements.push(database.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`));
    }
  }
  return statements;
}
