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
  id: text("id").primaryKey(), taskKey: text("task_key").notNull(), idempotencyKey: text("idempotency_key").notNull(), claimToken: text("claim_token"), state: text("state").notNull(), progress: real("progress").notNull().default(0), attempts: integer("attempts").notNull().default(0), availableAt: text("available_at").notNull(), startedAt: text("started_at"), completedAt: text("completed_at"), heartbeatAt: text("heartbeat_at"), detail: text("detail"), payloadJson: text("payload_json").notNull().default("{}"), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("idx_job_runs_idempotency").on(table.taskKey, table.idempotencyKey), index("idx_job_runs_ready").on(table.state, table.availableAt, table.createdAt)]);

export const libraryFiles = sqliteTable("library_files", {
  rootKey: text("root_key").notNull(), relativePath: text("relative_path").notNull(), size: integer("size").notNull(), modifiedMs: real("modified_ms").notNull(), scanGeneration: text("scan_generation").notNull(), probeJson: text("probe_json"), probeVersion: integer("probe_version").notNull().default(1), lastError: text("last_error"), updatedAt: text("updated_at").notNull(),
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
