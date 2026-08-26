ALTER TABLE `job_runs` ADD `cancel_requested_at` text;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `worker_id` text;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `deadline_at` text;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `result_json` text;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `parent_run_id` text;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `error_code` text;--> statement-breakpoint
ALTER TABLE `library_files` ADD `source_id` text;--> statement-breakpoint
ALTER TABLE `library_files` ADD `missing_since` text;--> statement-breakpoint
ALTER TABLE `library_files` ADD `inode_or_file_id` text;