CREATE TABLE `data_quality_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`trade_date` text NOT NULL,
	`event_type` text NOT NULL,
	`severity` text NOT NULL,
	`primary_source` text NOT NULL,
	`secondary_source` text NOT NULL,
	`primary_value` real NOT NULL,
	`secondary_value` real NOT NULL,
	`deviation_pct` real NOT NULL,
	`message` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `data_quality_events_date_type_idx` ON `data_quality_events` (`trade_date`,`event_type`);--> statement-breakpoint
CREATE INDEX `data_quality_events_severity_idx` ON `data_quality_events` (`severity`,`trade_date`);--> statement-breakpoint
CREATE TABLE `pipeline_locks` (
	`name` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`locked_until` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `roll_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`trade_date` text NOT NULL,
	`from_contract` text NOT NULL,
	`to_contract` text NOT NULL,
	`gap` real NOT NULL,
	`cumulative_adjustment` real NOT NULL,
	`confirmation_days` integer DEFAULT 2 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roll_events_trade_date_idx` ON `roll_events` (`trade_date`);--> statement-breakpoint
CREATE INDEX `roll_events_contract_idx` ON `roll_events` (`to_contract`);--> statement-breakpoint
CREATE TABLE `trading_calendar` (
	`trade_date` text PRIMARY KEY NOT NULL,
	`is_trading_day` integer NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`source` text NOT NULL,
	`confirmed_at` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `trading_calendar_status_idx` ON `trading_calendar` (`status`,`trade_date`);--> statement-breakpoint
ALTER TABLE `continuous_daily` ADD `model_close` real;--> statement-breakpoint
ALTER TABLE `continuous_daily` ADD `adjustment` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `continuous_daily` ADD `selection_method` text DEFAULT 'VENDOR_CONTINUOUS' NOT NULL;--> statement-breakpoint
ALTER TABLE `continuous_daily` ADD `quality_status` text DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE `continuous_daily` ADD `secondary_close` real;--> statement-breakpoint
ALTER TABLE `continuous_daily` ADD `source_gap_pct` real;--> statement-breakpoint
ALTER TABLE `market_daily` ADD `source` text DEFAULT 'SHFE' NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `trigger` text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `quality_events` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `roll_events` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `duration_ms` integer;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `calendar_version` text;