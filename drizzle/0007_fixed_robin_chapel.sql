CREATE TABLE `session_screenshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`task_id` text NOT NULL,
	`taken_at` text NOT NULL,
	`file_path` text NOT NULL,
	`display_id` integer,
	`width` integer,
	`height` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `work_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_screenshots_session` ON `session_screenshots` (`session_id`);--> statement-breakpoint
CREATE TABLE `task_evidences` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`task_id` text NOT NULL,
	`session_id` text,
	`type` text NOT NULL,
	`file_path` text,
	`file_name` text,
	`mime_type` text,
	`size_bytes` integer,
	`description` text,
	`uploaded_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `work_sessions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_task_evidences_task` ON `task_evidences` (`task_id`);--> statement-breakpoint
CREATE TABLE `task_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`task_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`last_error` text,
	`sent_at` text,
	`remote_result` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_task_reports_task` ON `task_reports` (`task_id`);--> statement-breakpoint
CREATE TABLE `work_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`task_id` text NOT NULL,
	`time_entry_id` text,
	`started_at` text NOT NULL,
	`ended_at` text,
	`duration_seconds` integer,
	`end_reason` text,
	`summary` text,
	`remote_worklog_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_work_sessions_task` ON `work_sessions` (`task_id`);--> statement-breakpoint
CREATE INDEX `idx_work_sessions_org` ON `work_sessions` (`organization_id`);--> statement-breakpoint
CREATE INDEX `idx_work_sessions_started` ON `work_sessions` (`started_at`);--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`provider` text NOT NULL,
	`base_url` text,
	`auth_type` text DEFAULT 'token' NOT NULL,
	`credentials` text,
	`assignee` text,
	`board_type` text DEFAULT 'kanban' NOT NULL,
	`board_id` text,
	`sync_cursor` text,
	`last_synced_at` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `workspace_id` text REFERENCES workspaces(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `external_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `external_key` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `external_url` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `parent_task_id` text REFERENCES tasks(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `assignee` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `is_assigned_to_me` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `status` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `sprint_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `board_column` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `last_synced_at` text;--> statement-breakpoint
CREATE INDEX `idx_tasks_workspace` ON `tasks` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `idx_tasks_status` ON `tasks` (`status`);--> statement-breakpoint
CREATE INDEX `idx_tasks_last_synced` ON `tasks` (`last_synced_at`);