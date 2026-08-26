CREATE TABLE `activity_log` (
	`id` text PRIMARY KEY NOT NULL,
	`severity` text NOT NULL,
	`category` text NOT NULL,
	`event_type` text NOT NULL,
	`user_id` text,
	`device_id` text,
	`item_id` text,
	`session_id` text,
	`task_run_id` text,
	`message` text NOT NULL,
	`detail_json` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_activity_log_created` ON `activity_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_activity_log_category_created` ON `activity_log` (`category`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_activity_log_severity_created` ON `activity_log` (`severity`,`created_at`);--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`client` text NOT NULL,
	`client_version` text NOT NULL,
	`profile_json` text NOT NULL,
	`profile_version` integer DEFAULT 1 NOT NULL,
	`last_seen_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_devices_id` ON `devices` (`id`);--> statement-breakpoint
CREATE INDEX `idx_devices_user_seen` ON `devices` (`user_id`,`last_seen_at`);--> statement-breakpoint
CREATE TABLE `event_consumers` (
	`consumer` text NOT NULL,
	`event_id` text NOT NULL,
	`processed_at` text NOT NULL,
	PRIMARY KEY(`consumer`, `event_id`)
);
--> statement-breakpoint
CREATE TABLE `event_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`event_version` integer NOT NULL,
	`aggregate_type` text NOT NULL,
	`aggregate_id` text NOT NULL,
	`actor_user_id` text,
	`correlation_id` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	`published_at` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` text NOT NULL,
	`last_error` text
);
--> statement-breakpoint
CREATE INDEX `idx_event_outbox_delivery` ON `event_outbox` (`published_at`,`next_attempt_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_event_outbox_aggregate` ON `event_outbox` (`aggregate_type`,`aggregate_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `external_ids` (
	`item_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`item_id`, `provider`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_external_ids_provider_id` ON `external_ids` (`provider`,`external_id`);--> statement-breakpoint
CREATE TABLE `library_items` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`parent_id` text,
	`preferred_title` text NOT NULL,
	`sort_title` text NOT NULL,
	`year` integer,
	`index_number` integer,
	`parent_index_number` integer,
	`runtime_seconds` real,
	`state` text NOT NULL,
	`metadata_revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_library_items_parent_kind_index` ON `library_items` (`parent_id`,`kind`,`index_number`);--> statement-breakpoint
CREATE INDEX `idx_library_items_kind_sort` ON `library_items` (`kind`,`sort_title`);--> statement-breakpoint
CREATE INDEX `idx_library_items_state_updated` ON `library_items` (`state`,`updated_at`);--> statement-breakpoint
CREATE TABLE `media_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_key` text NOT NULL,
	`protocol` text NOT NULL,
	`display_name` text NOT NULL,
	`container` text,
	`size` integer,
	`duration_seconds` real,
	`overall_bit_rate` integer,
	`seekable` integer DEFAULT true NOT NULL,
	`requires_opening` integer DEFAULT false NOT NULL,
	`supports_range` integer DEFAULT true NOT NULL,
	`available` integer DEFAULT true NOT NULL,
	`fingerprint` text NOT NULL,
	`probe_version` integer DEFAULT 1 NOT NULL,
	`last_probed_at` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_media_sources_provider_key` ON `media_sources` (`provider`,`provider_key`);--> statement-breakpoint
CREATE INDEX `idx_media_sources_item_available` ON `media_sources` (`item_id`,`available`);--> statement-breakpoint
CREATE INDEX `idx_media_sources_fingerprint_probe` ON `media_sources` (`fingerprint`,`probe_version`);--> statement-breakpoint
CREATE TABLE `metadata_values` (
	`item_id` text NOT NULL,
	`field` text NOT NULL,
	`language` text NOT NULL,
	`value_json` text NOT NULL,
	`provider` text NOT NULL,
	`confidence` real DEFAULT 1 NOT NULL,
	`provider_revision` text,
	`fetched_at` text NOT NULL,
	`selected` integer DEFAULT false NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`item_id`, `field`, `language`, `provider`)
);
--> statement-breakpoint
CREATE INDEX `idx_metadata_values_item_selected` ON `metadata_values` (`item_id`,`selected`);--> statement-breakpoint
CREATE TABLE `playback_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`item_id` text NOT NULL,
	`source_id` text NOT NULL,
	`plan_json` text NOT NULL,
	`plan_signature` text NOT NULL,
	`transcode_job_id` text,
	`state` text NOT NULL,
	`position_seconds` real DEFAULT 0 NOT NULL,
	`client_sequence` integer DEFAULT 0 NOT NULL,
	`failure_code` text,
	`last_heartbeat_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`ended_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_playback_sessions_user_state_updated` ON `playback_sessions` (`user_id`,`state`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_playback_sessions_transcode_state` ON `playback_sessions` (`transcode_job_id`,`state`);--> statement-breakpoint
CREATE INDEX `idx_playback_sessions_heartbeat_state` ON `playback_sessions` (`last_heartbeat_at`,`state`);--> statement-breakpoint
CREATE TABLE `task_definitions` (
	`task_key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`default_trigger_json` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`max_runtime_seconds` integer NOT NULL,
	`max_attempts` integer NOT NULL,
	`concurrency_group` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_history` (
	`id` text PRIMARY KEY NOT NULL,
	`job_run_id` text NOT NULL,
	`task_key` text NOT NULL,
	`status` text NOT NULL,
	`trigger` text NOT NULL,
	`started_at` text,
	`ended_at` text,
	`duration_ms` integer,
	`detail` text,
	`error_code` text,
	`error_stack` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_task_history_key_started` ON `task_history` (`task_key`,`started_at`);--> statement-breakpoint
CREATE TABLE `trickplay_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`source_fingerprint` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`interval_seconds` integer NOT NULL,
	`tile_columns` integer NOT NULL,
	`tile_rows` integer NOT NULL,
	`image_count` integer NOT NULL,
	`artifact_prefix` text NOT NULL,
	`state` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_trickplay_source_fingerprint_width` ON `trickplay_sets` (`source_id`,`source_fingerprint`,`width`);