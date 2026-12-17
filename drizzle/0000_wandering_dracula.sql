CREATE TABLE `continuous_daily` (
	`trade_date` text PRIMARY KEY NOT NULL,
	`contract` text NOT NULL,
	`open` real NOT NULL,
	`high` real NOT NULL,
	`low` real NOT NULL,
	`close` real NOT NULL,
	`settlement` real NOT NULL,
	`volume` integer NOT NULL,
	`open_interest` integer NOT NULL,
	`source` text DEFAULT 'SHFE' NOT NULL,
	`fetched_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `continuous_daily_date_idx` ON `continuous_daily` (`trade_date`);--> statement-breakpoint
CREATE TABLE `market_daily` (
	`trade_date` text NOT NULL,
	`contract` text NOT NULL,
	`product` text DEFAULT 'AL' NOT NULL,
	`previous_settlement` real DEFAULT 0 NOT NULL,
	`open` real DEFAULT 0 NOT NULL,
	`high` real DEFAULT 0 NOT NULL,
	`low` real DEFAULT 0 NOT NULL,
	`close` real DEFAULT 0 NOT NULL,
	`settlement` real DEFAULT 0 NOT NULL,
	`volume` integer DEFAULT 0 NOT NULL,
	`open_interest` integer DEFAULT 0 NOT NULL,
	`turnover` real DEFAULT 0 NOT NULL,
	`source_url` text NOT NULL,
	`fetched_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`trade_date`, `contract`)
);
--> statement-breakpoint
CREATE INDEX `market_daily_date_idx` ON `market_daily` (`trade_date`);--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`status` text NOT NULL,
	`fetched_dates` integer DEFAULT 0 NOT NULL,
	`rows_upserted` integer DEFAULT 0 NOT NULL,
	`error` text,
	`started_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`finished_at` text
);
