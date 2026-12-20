CREATE TABLE `block_refs` (
	`source_block_id` text NOT NULL,
	`target_block_id` text NOT NULL,
	PRIMARY KEY(`source_block_id`, `target_block_id`),
	FOREIGN KEY (`source_block_id`) REFERENCES `blocks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_block_refs_target` ON `block_refs` (`target_block_id`);