CREATE TABLE `forecast_points` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`snapshot_id` integer NOT NULL,
	`horizon` integer NOT NULL,
	`target_date` text NOT NULL,
	`current_price` real NOT NULL,
	`target_price` real NOT NULL,
	`probability` real NOT NULL,
	`low_50` real NOT NULL,
	`high_50` real NOT NULL,
	`low_75` real NOT NULL,
	`high_75` real NOT NULL,
	`low_95` real NOT NULL,
	`high_95` real NOT NULL,
	`actual_close` real,
	`evaluated_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forecast_points_snapshot_horizon_idx` ON `forecast_points` (`snapshot_id`,`horizon`);--> statement-breakpoint
CREATE INDEX `forecast_points_target_date_idx` ON `forecast_points` (`target_date`);--> statement-breakpoint
CREATE TABLE `forecast_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`data_date` text NOT NULL,
	`model_version` text NOT NULL,
	`source` text NOT NULL,
	`row_count` integer NOT NULL,
	`report_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forecast_snapshots_data_model_idx` ON `forecast_snapshots` (`data_date`,`model_version`);--> statement-breakpoint
CREATE INDEX `forecast_snapshots_data_date_idx` ON `forecast_snapshots` (`data_date`);