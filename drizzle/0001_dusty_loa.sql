CREATE TABLE `audiobook_acquisitions` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`title` text NOT NULL,
	`author` text NOT NULL,
	`query` text NOT NULL,
	`state` text NOT NULL,
	`torbox_job_id` text,
	`release_title` text,
	`detail` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audiobook_acquisitions_book_state` ON `audiobook_acquisitions` (`book_id`,`state`);--> statement-breakpoint
CREATE TABLE `audiobook_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`acquisition_id` text,
	`edition_id` text,
	`file_name` text NOT NULL,
	`relative_path` text NOT NULL,
	`chapter_index` integer NOT NULL,
	`chapter_title` text NOT NULL,
	`chapters_json` text DEFAULT '[]' NOT NULL,
	`duration_seconds` integer,
	`state` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audiobook_assets_book_chapter` ON `audiobook_assets` (`book_id`,`chapter_index`);--> statement-breakpoint
CREATE TABLE `audiobook_bookmarks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`chapter_index` integer NOT NULL,
	`position_seconds` integer NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audiobook_bookmarks_user_book` ON `audiobook_bookmarks` (`user_id`,`book_id`);--> statement-breakpoint
CREATE TABLE `audiobook_follows` (
	`user_id` text NOT NULL,
	`author_id` text NOT NULL,
	`author_name` text NOT NULL,
	`followed_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audiobook_follows_user` ON `audiobook_follows` (`user_id`);--> statement-breakpoint
CREATE TABLE `audiobook_progress` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`title` text NOT NULL,
	`author` text NOT NULL,
	`cover_url` text,
	`asset_id` text,
	`chapter_index` integer DEFAULT 0 NOT NULL,
	`position_seconds` integer DEFAULT 0 NOT NULL,
	`total_position_seconds` integer DEFAULT 0 NOT NULL,
	`duration_seconds` integer DEFAULT 0 NOT NULL,
	`playback_rate` integer DEFAULT 100 NOT NULL,
	`completed` integer DEFAULT false NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audiobook_progress_user_updated` ON `audiobook_progress` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `job_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`task_key` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`claim_token` text,
	`state` text NOT NULL,
	`progress` real DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`available_at` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`heartbeat_at` text,
	`detail` text,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_job_runs_idempotency` ON `job_runs` (`task_key`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `idx_job_runs_ready` ON `job_runs` (`state`,`available_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `library_files` (
	`root_key` text NOT NULL,
	`relative_path` text NOT NULL,
	`size` integer NOT NULL,
	`modified_ms` real NOT NULL,
	`scan_generation` text NOT NULL,
	`probe_json` text,
	`probe_version` integer DEFAULT 1 NOT NULL,
	`last_error` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`root_key`, `relative_path`)
);
--> statement-breakpoint
CREATE INDEX `idx_library_files_generation` ON `library_files` (`root_key`,`scan_generation`);--> statement-breakpoint
CREATE TABLE `media_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`tvdb_id` integer NOT NULL,
	`media_type` text NOT NULL,
	`scope` text NOT NULL,
	`state` text NOT NULL,
	`duration` integer,
	`container` text,
	`checksum` text,
	`acquisition_id` text,
	`season_number` integer,
	`episode_number` integer,
	`audio_tier` integer DEFAULT 0 NOT NULL,
	`upgrade_checked_at` text,
	`verified_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_media_assets_episode` ON `media_assets` (`tvdb_id`,`media_type`,`season_number`,`episode_number`);--> statement-breakpoint
CREATE TABLE `retention_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`tvdb_id` integer NOT NULL,
	`media_type` text NOT NULL,
	`scope` text NOT NULL,
	`season_number` integer,
	`keep` integer NOT NULL,
	`title` text NOT NULL,
	`year` text,
	`imdb_id` text,
	`is_anime` integer DEFAULT false NOT NULL,
	`episode_map` text DEFAULT '[]' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_retention_policies_keep` ON `retention_policies` (`keep`);--> statement-breakpoint
CREATE TABLE `novi_schema_migrations` (
	`id` text PRIMARY KEY NOT NULL,
	`applied_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `search_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`quality` integer NOT NULL,
	`efficient_size` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`built_in` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `server_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_search_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_watchlist` (
	`user_id` text NOT NULL,
	`media_type` text NOT NULL,
	`media_id` text NOT NULL,
	`title` text NOT NULL,
	`image_url` text,
	`year` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `media_type`, `media_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_user_watchlist_user_type_added` ON `user_watchlist` (`user_id`,`media_type`,`added_at`);--> statement-breakpoint
ALTER TABLE `acquisitions` ADD `is_anime` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `acquisitions` ADD `episode_map` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `acquisitions` ADD `minimum_audio_tier` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `acquisitions` ADD `attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `acquisitions` ADD `next_attempt_at` text;