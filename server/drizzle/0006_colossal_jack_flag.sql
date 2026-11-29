CREATE TABLE `chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`block_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`block_id`) REFERENCES `blocks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_chat_messages_block` ON `chat_messages` (`block_id`);