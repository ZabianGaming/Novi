CREATE TABLE `acquisitions` (
	`id` text PRIMARY KEY NOT NULL,
	`tvdb_id` integer NOT NULL,
	`media_type` text NOT NULL,
	`title` text NOT NULL,
	`scope` text NOT NULL,
	`query` text NOT NULL,
	`mode` text NOT NULL,
	`state` text NOT NULL,
	`provider_id` text,
	`release_title` text,
	`torbox_job_id` text,
	`torrent_id` integer,
	`file_id` integer,
	`storage_key` text,
	`detail` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_acquisitions_state_updated` ON `acquisitions` (`state`,`updated_at`);--> statement-breakpoint
CREATE TABLE `indexer_configurations` (
	`id` text PRIMARY KEY NOT NULL,
	`definition_id` text NOT NULL,
	`name` text NOT NULL,
	`protocol` text NOT NULL,
	`base_url` text NOT NULL,
	`encrypted_api_key` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 25 NOT NULL,
	`categories` text DEFAULT '[]' NOT NULL,
	`allow_private_address` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_indexer_configurations_enabled_priority` ON `indexer_configurations` (`enabled`,`priority`);