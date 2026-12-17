CREATE TABLE `news_observations` (
	`product` text NOT NULL,
	`digest` text NOT NULL,
	`headline` text NOT NULL,
	`link` text NOT NULL,
	`published` text NOT NULL,
	`observed` text NOT NULL,
	`score` real NOT NULL,
	`source` text NOT NULL,
	PRIMARY KEY(`product`, `digest`)
);
--> statement-breakpoint
CREATE INDEX `observed_code_day` ON `news_observations` (`product`,`observed`);--> statement-breakpoint
CREATE TABLE `product_signals` (
	`product` text PRIMARY KEY NOT NULL,
	`data_date` text NOT NULL,
	`payload` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
