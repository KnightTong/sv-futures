CREATE TABLE `event_sync_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`status` text NOT NULL,
	`trigger` text DEFAULT 'manual' NOT NULL,
	`source_count` integer DEFAULT 0 NOT NULL,
	`successful_sources` integer DEFAULT 0 NOT NULL,
	`items_seen` integer DEFAULT 0 NOT NULL,
	`events_upserted` integer DEFAULT 0 NOT NULL,
	`errors_json` text DEFAULT '[]' NOT NULL,
	`started_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `event_sync_runs_started_idx` ON `event_sync_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `market_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_key` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`source_name` text NOT NULL,
	`source_domain` text NOT NULL,
	`language` text NOT NULL,
	`category` text NOT NULL,
	`direction` text NOT NULL,
	`risk_level` text NOT NULL,
	`risk_score` integer NOT NULL,
	`confidence` integer NOT NULL,
	`horizon_label` text NOT NULL,
	`why_it_matters` text NOT NULL,
	`reasons_json` text NOT NULL,
	`matched_terms_json` text NOT NULL,
	`source_tier` text NOT NULL,
	`published_at` text NOT NULL,
	`first_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `market_events_event_key_idx` ON `market_events` (`event_key`);--> statement-breakpoint
CREATE INDEX `market_events_published_idx` ON `market_events` (`published_at`);--> statement-breakpoint
CREATE INDEX `market_events_category_risk_idx` ON `market_events` (`category`,`risk_score`);