import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const indexerConfigurations = sqliteTable("indexer_configurations", {
  id: text("id").primaryKey(), definitionId: text("definition_id").notNull(), name: text("name").notNull(), protocol: text("protocol").notNull(), baseUrl: text("base_url").notNull(), encryptedApiKey: text("encrypted_api_key").notNull(), enabled: integer("enabled", { mode: "boolean" }).notNull().default(true), priority: integer("priority").notNull().default(25), categories: text("categories").notNull().default("[]"), allowPrivateAddress: integer("allow_private_address", { mode: "boolean" }).notNull().default(false), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_indexer_configurations_enabled_priority").on(table.enabled, table.priority)]);

export const acquisitions = sqliteTable("acquisitions", {
  id: text("id").primaryKey(), tvdbId: integer("tvdb_id").notNull(), mediaType: text("media_type").notNull(), title: text("title").notNull(), scope: text("scope").notNull(), query: text("query").notNull(), mode: text("mode").notNull(), state: text("state").notNull(), providerId: text("provider_id"), releaseTitle: text("release_title"), torboxJobId: text("torbox_job_id"), torrentId: integer("torrent_id"), fileId: integer("file_id"), storageKey: text("storage_key"), detail: text("detail"), isAnime: integer("is_anime", { mode: "boolean" }).notNull().default(false), episodeMap: text("episode_map").notNull().default("[]"), minimumAudioTier: integer("minimum_audio_tier").notNull().default(0), attempts: integer("attempts").notNull().default(0), nextAttemptAt: text("next_attempt_at"), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_acquisitions_state_updated").on(table.state, table.updatedAt)]);

export const mediaAssets = sqliteTable("media_assets", {
  id: text("id").primaryKey(), tvdbId: integer("tvdb_id").notNull(), mediaType: text("media_type").notNull(), scope: text("scope").notNull(), state: text("state").notNull(), duration: integer("duration"), container: text("container"), checksum: text("checksum"), acquisitionId: text("acquisition_id"), seasonNumber: integer("season_number"), episodeNumber: integer("episode_number"), audioTier: integer("audio_tier").notNull().default(0), upgradeCheckedAt: text("upgrade_checked_at"), verifiedAt: text("verified_at"), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_media_assets_episode").on(table.tvdbId, table.mediaType, table.seasonNumber, table.episodeNumber)]);

export const schemaMigrations = sqliteTable("novi_schema_migrations", {
  id: text("id").primaryKey(), appliedAt: text("applied_at").notNull(),
});

export const jobRuns = sqliteTable("job_runs", {
  id: text("id").primaryKey(), taskKey: text("task_key").notNull(), idempotencyKey: text("idempotency_key").notNull(), claimToken: text("claim_token"), state: text("state").notNull(), progress: real("progress").notNull().default(0), attempts: integer("attempts").notNull().default(0), availableAt: text("available_at").notNull(), startedAt: text("started_at"), completedAt: text("completed_at"), heartbeatAt: text("heartbeat_at"), detail: text("detail"), payloadJson: text("payload_json").notNull().default("{}"), cancelRequestedAt: text("cancel_requested_at"), workerId: text("worker_id"), deadlineAt: text("deadline_at"), resultJson: text("result_json"), parentRunId: text("parent_run_id"), errorCode: text("error_code"), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("idx_job_runs_idempotency").on(table.taskKey, table.idempotencyKey), index("idx_job_runs_ready").on(table.state, table.availableAt, table.createdAt)]);

export const libraryFiles = sqliteTable("library_files", {
  rootKey: text("root_key").notNull(), relativePath: text("relative_path").notNull(), size: integer("size").notNull(), modifiedMs: real("modified_ms").notNull(), scanGeneration: text("scan_generation").notNull(), probeJson: text("probe_json"), probeVersion: integer("probe_version").notNull().default(1), lastError: text("last_error"), sourceId: text("source_id"), missingSince: text("missing_since"), inodeOrFileId: text("inode_or_file_id"), updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.rootKey, table.relativePath] }), index("idx_library_files_generation").on(table.rootKey, table.scanGeneration)]);

export const serverSettings = sqliteTable("server_settings", {
  key: text("key").primaryKey(), value: text("value").notNull(), updatedAt: text("updated_at").notNull(),
});

export const searchProfiles = sqliteTable("search_profiles", {
  id: text("id").primaryKey(), name: text("name").notNull(), quality: integer("quality").notNull(), efficientSize: integer("efficient_size").notNull(), version: integer("version").notNull().default(1), builtIn: integer("built_in", { mode: "boolean" }).notNull().default(false), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
});

export const userSearchProfiles = sqliteTable("user_search_profiles", {
  userId: text("user_id").primaryKey(), profileId: text("profile_id").notNull(), updatedAt: text("updated_at").notNull(),
});

export const retentionPolicies = sqliteTable("retention_policies", {
  id: text("id").primaryKey(), tvdbId: integer("tvdb_id").notNull(), mediaType: text("media_type").notNull(), scope: text("scope").notNull(), seasonNumber: integer("season_number"), keep: integer("keep", { mode: "boolean" }).notNull(), title: text("title").notNull(), year: text("year"), imdbId: text("imdb_id"), isAnime: integer("is_anime", { mode: "boolean" }).notNull().default(false), episodeMap: text("episode_map").notNull().default("[]"), createdBy: text("created_by").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_retention_policies_keep").on(table.keep)]);

export const audiobookFollows = sqliteTable("audiobook_follows", {
  userId: text("user_id").notNull(), authorId: text("author_id").notNull(), authorName: text("author_name").notNull(), followedAt: text("followed_at").notNull(),
}, (table) => [index("idx_audiobook_follows_user").on(table.userId)]);

export const userWatchlist = sqliteTable("user_watchlist", {
  userId: text("user_id").notNull(), mediaType: text("media_type").notNull(), mediaId: text("media_id").notNull(), title: text("title").notNull(), imageUrl: text("image_url"), year: text("year"), metadataJson: text("metadata_json").notNull().default("{}"), addedAt: text("added_at").notNull(),
}, (table) => [primaryKey({ columns: [table.userId, table.mediaType, table.mediaId] }), index("idx_user_watchlist_user_type_added").on(table.userId, table.mediaType, table.addedAt)]);

export const audiobookProgress = sqliteTable("audiobook_progress", {
  userId: text("user_id").notNull(), bookId: text("book_id").notNull(), title: text("title").notNull(), author: text("author").notNull(), coverUrl: text("cover_url"), assetId: text("asset_id"), chapterIndex: integer("chapter_index").notNull().default(0), positionSeconds: integer("position_seconds").notNull().default(0), totalPositionSeconds: integer("total_position_seconds").notNull().default(0), durationSeconds: integer("duration_seconds").notNull().default(0), playbackRate: integer("playback_rate").notNull().default(100), completed: integer("completed", { mode: "boolean" }).notNull().default(false), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_audiobook_progress_user_updated").on(table.userId, table.updatedAt)]);

export const audiobookBookmarks = sqliteTable("audiobook_bookmarks", {
  id: text("id").primaryKey(), userId: text("user_id").notNull(), bookId: text("book_id").notNull(), chapterIndex: integer("chapter_index").notNull(), positionSeconds: integer("position_seconds").notNull(), note: text("note").notNull().default(""), createdAt: text("created_at").notNull(),
}, (table) => [index("idx_audiobook_bookmarks_user_book").on(table.userId, table.bookId)]);

export const audiobookAcquisitions = sqliteTable("audiobook_acquisitions", {
  id: text("id").primaryKey(), bookId: text("book_id").notNull(), title: text("title").notNull(), author: text("author").notNull(), query: text("query").notNull(), state: text("state").notNull(), torboxJobId: text("torbox_job_id"), releaseTitle: text("release_title"), detail: text("detail"), createdBy: text("created_by").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_audiobook_acquisitions_book_state").on(table.bookId, table.state)]);

export const audiobookAssets = sqliteTable("audiobook_assets", {
  id: text("id").primaryKey(), bookId: text("book_id").notNull(), acquisitionId: text("acquisition_id"), editionId: text("edition_id"), fileName: text("file_name").notNull(), relativePath: text("relative_path").notNull(), chapterIndex: integer("chapter_index").notNull(), chapterTitle: text("chapter_title").notNull(), chaptersJson: text("chapters_json").notNull().default("[]"), durationSeconds: integer("duration_seconds"), state: text("state").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_audiobook_assets_book_chapter").on(table.bookId, table.chapterIndex)]);

export const libraryItems = sqliteTable("library_items", {
  id: text("id").primaryKey(), kind: text("kind").notNull(), parentId: text("parent_id"), preferredTitle: text("preferred_title").notNull(), sortTitle: text("sort_title").notNull(), year: integer("year"), indexNumber: integer("index_number"), parentIndexNumber: integer("parent_index_number"), runtimeSeconds: real("runtime_seconds"), state: text("state").notNull(), metadataRevision: integer("metadata_revision").notNull().default(1), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_library_items_parent_kind_index").on(table.parentId, table.kind, table.indexNumber), index("idx_library_items_kind_sort").on(table.kind, table.sortTitle), index("idx_library_items_state_updated").on(table.state, table.updatedAt)]);

export const externalIds = sqliteTable("external_ids", {
  itemId: text("item_id").notNull(), provider: text("provider").notNull(), externalId: text("external_id").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.itemId, table.provider] }), uniqueIndex("idx_external_ids_provider_id").on(table.provider, table.externalId)]);

export const mediaSources = sqliteTable("media_sources", {
  id: text("id").primaryKey(), itemId: text("item_id").notNull(), provider: text("provider").notNull(), providerKey: text("provider_key").notNull(), protocol: text("protocol").notNull(), displayName: text("display_name").notNull(), container: text("container"), size: integer("size"), durationSeconds: real("duration_seconds"), overallBitRate: integer("overall_bit_rate"), seekable: integer("seekable", { mode: "boolean" }).notNull().default(true), requiresOpening: integer("requires_opening", { mode: "boolean" }).notNull().default(false), supportsRange: integer("supports_range", { mode: "boolean" }).notNull().default(true), available: integer("available", { mode: "boolean" }).notNull().default(true), fingerprint: text("fingerprint").notNull(), probeVersion: integer("probe_version").notNull().default(1), lastProbedAt: text("last_probed_at"), lastError: text("last_error"), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("idx_media_sources_provider_key").on(table.provider, table.providerKey), index("idx_media_sources_item_available").on(table.itemId, table.available), index("idx_media_sources_fingerprint_probe").on(table.fingerprint, table.probeVersion)]);

export const metadataValues = sqliteTable("metadata_values", {
  itemId: text("item_id").notNull(), field: text("field").notNull(), language: text("language").notNull(), valueJson: text("value_json").notNull(), provider: text("provider").notNull(), confidence: real("confidence").notNull().default(1), providerRevision: text("provider_revision"), fetchedAt: text("fetched_at").notNull(), selected: integer("selected", { mode: "boolean" }).notNull().default(false), updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.itemId, table.field, table.language, table.provider] }), index("idx_metadata_values_item_selected").on(table.itemId, table.selected)]);

export const devices = sqliteTable("devices", {
  id: text("id").notNull(), userId: text("user_id").notNull(), name: text("name").notNull(), client: text("client").notNull(), clientVersion: text("client_version").notNull(), profileJson: text("profile_json").notNull(), profileVersion: integer("profile_version").notNull().default(1), lastSeenAt: text("last_seen_at").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.userId, table.id] }), uniqueIndex("idx_devices_id").on(table.id), index("idx_devices_user_seen").on(table.userId, table.lastSeenAt)]);

export const playbackSessions = sqliteTable("playback_sessions", {
  id: text("id").primaryKey(), userId: text("user_id").notNull(), deviceId: text("device_id").notNull(), itemId: text("item_id").notNull(), sourceId: text("source_id").notNull(), planJson: text("plan_json").notNull(), planSignature: text("plan_signature").notNull(), transcodeJobId: text("transcode_job_id"), state: text("state").notNull(), positionSeconds: real("position_seconds").notNull().default(0), clientSequence: integer("client_sequence").notNull().default(0), failureCode: text("failure_code"), lastHeartbeatAt: text("last_heartbeat_at").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(), endedAt: text("ended_at"),
}, (table) => [index("idx_playback_sessions_user_state_updated").on(table.userId, table.state, table.updatedAt), index("idx_playback_sessions_transcode_state").on(table.transcodeJobId, table.state), index("idx_playback_sessions_heartbeat_state").on(table.lastHeartbeatAt, table.state)]);

export const taskDefinitions = sqliteTable("task_definitions", {
  taskKey: text("task_key").primaryKey(), name: text("name").notNull(), description: text("description").notNull(), defaultTriggerJson: text("default_trigger_json").notNull(), enabled: integer("enabled", { mode: "boolean" }).notNull().default(true), maxRuntimeSeconds: integer("max_runtime_seconds").notNull(), maxAttempts: integer("max_attempts").notNull(), concurrencyGroup: text("concurrency_group").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
});

export const taskHistory = sqliteTable("task_history", {
  id: text("id").primaryKey(), jobRunId: text("job_run_id").notNull(), taskKey: text("task_key").notNull(), status: text("status").notNull(), trigger: text("trigger").notNull(), startedAt: text("started_at"), endedAt: text("ended_at"), durationMs: integer("duration_ms"), detail: text("detail"), errorCode: text("error_code"), errorStack: text("error_stack"), createdAt: text("created_at").notNull(),
}, (table) => [index("idx_task_history_key_started").on(table.taskKey, table.startedAt)]);

export const eventOutbox = sqliteTable("event_outbox", {
  id: text("id").primaryKey(), eventType: text("event_type").notNull(), eventVersion: integer("event_version").notNull(), aggregateType: text("aggregate_type").notNull(), aggregateId: text("aggregate_id").notNull(), actorUserId: text("actor_user_id"), correlationId: text("correlation_id").notNull(), payloadJson: text("payload_json").notNull(), createdAt: text("created_at").notNull(), publishedAt: text("published_at"), attempts: integer("attempts").notNull().default(0), nextAttemptAt: text("next_attempt_at").notNull(), lastError: text("last_error"),
}, (table) => [index("idx_event_outbox_delivery").on(table.publishedAt, table.nextAttemptAt, table.createdAt), index("idx_event_outbox_aggregate").on(table.aggregateType, table.aggregateId, table.createdAt)]);

export const eventConsumers = sqliteTable("event_consumers", {
  consumer: text("consumer").notNull(), eventId: text("event_id").notNull(), processedAt: text("processed_at").notNull(),
}, (table) => [primaryKey({ columns: [table.consumer, table.eventId] })]);

export const activityLog = sqliteTable("activity_log", {
  id: text("id").primaryKey(), severity: text("severity").notNull(), category: text("category").notNull(), eventType: text("event_type").notNull(), userId: text("user_id"), deviceId: text("device_id"), itemId: text("item_id"), sessionId: text("session_id"), taskRunId: text("task_run_id"), message: text("message").notNull(), detailJson: text("detail_json"), createdAt: text("created_at").notNull(),
}, (table) => [index("idx_activity_log_created").on(table.createdAt), index("idx_activity_log_category_created").on(table.category, table.createdAt), index("idx_activity_log_severity_created").on(table.severity, table.createdAt)]);

export const trickplaySets = sqliteTable("trickplay_sets", {
  id: text("id").primaryKey(), sourceId: text("source_id").notNull(), sourceFingerprint: text("source_fingerprint").notNull(), width: integer("width").notNull(), height: integer("height").notNull(), intervalSeconds: integer("interval_seconds").notNull(), tileColumns: integer("tile_columns").notNull(), tileRows: integer("tile_rows").notNull(), imageCount: integer("image_count").notNull(), artifactPrefix: text("artifact_prefix").notNull(), state: text("state").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("idx_trickplay_source_fingerprint_width").on(table.sourceId, table.sourceFingerprint, table.width)]);
