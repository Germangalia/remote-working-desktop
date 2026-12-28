CREATE TABLE `clients` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_clients_organization` ON `clients` (`organization_id`);--> statement-breakpoint
CREATE TABLE `local_memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`role` text DEFAULT 'owner' NOT NULL,
	`is_placeholder` integer DEFAULT false NOT NULL,
	`billable_rate` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `local_users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `local_organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`is_personal` integer DEFAULT true NOT NULL,
	`billable_rate` integer,
	`employees_can_see_billable_rates` integer DEFAULT false NOT NULL,
	`employees_can_manage_tasks` integer DEFAULT true NOT NULL,
	`prevent_overlapping_time_entries` integer DEFAULT false NOT NULL,
	`breaks_enabled` integer DEFAULT false NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`currency_symbol` text DEFAULT '€' NOT NULL,
	`number_format` text DEFAULT 'point-comma' NOT NULL,
	`currency_format` text DEFAULT 'symbol-after-with-space' NOT NULL,
	`date_format` text DEFAULT 'point-separated-d-m-yyyy' NOT NULL,
	`interval_format` text DEFAULT 'hours-minutes-colon-separated' NOT NULL,
	`time_format` text DEFAULT '24-hours' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `local_users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`timezone` text NOT NULL,
	`week_start` text DEFAULT 'monday' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `local_users_email_unique` ON `local_users` (`email`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT '#3b82f6' NOT NULL,
	`client_id` text,
	`is_archived` integer DEFAULT false NOT NULL,
	`billable_rate` integer,
	`is_billable` integer DEFAULT false NOT NULL,
	`estimated_time` integer,
	`is_public` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_projects_organization` ON `projects` (`organization_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_tags_organization` ON `tags` (`organization_id`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`is_done` integer DEFAULT false NOT NULL,
	`estimated_time` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_tasks_organization` ON `tasks` (`organization_id`);--> statement-breakpoint
CREATE INDEX `idx_tasks_project` ON `tasks` (`project_id`);--> statement-breakpoint
CREATE TABLE `time_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`description` text,
	`start` text NOT NULL,
	`end` text,
	`duration` integer,
	`task_id` text,
	`project_id` text,
	`tags` text NOT NULL,
	`billable` integer DEFAULT false NOT NULL,
	`type` text DEFAULT 'work' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `local_organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `local_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_time_entries_organization_start` ON `time_entries` (`organization_id`,`start`);--> statement-breakpoint
CREATE INDEX `idx_time_entries_user_start` ON `time_entries` (`user_id`,`start`);