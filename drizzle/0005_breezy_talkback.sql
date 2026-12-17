CREATE TABLE `forecast_score_revisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`point_id` integer NOT NULL,
	`old_target` text NOT NULL,
	`old_close` real,
	`old_evaluated_at` text,
	`new_target` text NOT NULL,
	`new_close` real,
	`reason` text NOT NULL,
	`corrected_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `score_revision_point_idx` ON `forecast_score_revisions` (`point_id`);