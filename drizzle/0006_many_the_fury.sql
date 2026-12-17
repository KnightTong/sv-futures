CREATE TABLE `futures_daily` (
	`product` text NOT NULL,
	`trade_date` text NOT NULL,
	`contract` text NOT NULL,
	`open` real NOT NULL,
	`high` real NOT NULL,
	`low` real NOT NULL,
	`close` real NOT NULL,
	`settlement` real NOT NULL,
	`volume` integer NOT NULL,
	`open_interest` integer NOT NULL,
	`source` text DEFAULT 'SHFE' NOT NULL,
	`model_close` real,
	`adjustment` real DEFAULT 0 NOT NULL,
	`selection_method` text DEFAULT 'VENDOR_CONTINUOUS' NOT NULL,
	`quality_status` text DEFAULT 'unverified' NOT NULL,
	`secondary_close` real,
	`source_gap_pct` real,
	`fetched_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`product`, `trade_date`)
);
--> statement-breakpoint
DROP INDEX `data_quality_events_date_type_idx`;--> statement-breakpoint
ALTER TABLE `data_quality_events` ADD `product` text DEFAULT 'AL' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `quality_product_date_type_idx` ON `data_quality_events` (`product`,`trade_date`,`event_type`);--> statement-breakpoint
DROP INDEX `roll_events_trade_date_idx`;--> statement-breakpoint
ALTER TABLE `roll_events` ADD `product` text DEFAULT 'AL' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `roll_events_product_date_idx` ON `roll_events` (`product`,`trade_date`);--> statement-breakpoint
ALTER TABLE `forecast_snapshots` ADD `product` text DEFAULT 'AL' NOT NULL;--> statement-breakpoint
CREATE INDEX `snapshots_product_date_idx` ON `forecast_snapshots` (`product`,`data_date`);--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `product` text DEFAULT 'AL' NOT NULL;--> statement-breakpoint
CREATE INDEX `sync_product_run_idx` ON `sync_runs` (`product`,`id`);