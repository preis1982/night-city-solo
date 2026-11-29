CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`campaign_id` text NOT NULL,
	`no` integer NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`started_turn` integer NOT NULL,
	`ended_turn` integer,
	`recap` text DEFAULT '' NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_campaign_no` ON `sessions` (`campaign_id`,`no`);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `story` text DEFAULT '' NOT NULL;