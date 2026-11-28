DROP INDEX `instances_by_owner`;--> statement-breakpoint
CREATE INDEX `instances_by_owner_createdAt_id` ON `instances` (`ownerId`,`createdAt`,`id`);--> statement-breakpoint
DROP INDEX `logs_id_unique`;--> statement-breakpoint
DROP INDEX `mailMessages_by_mailbox_direction_seq`;--> statement-breakpoint
CREATE INDEX `mailMessages_by_mailbox_direction_seq_read_timestamp` ON `mailMessages` (`mailboxId`,`direction`,`seq`,`isRead`,`timestamp`);--> statement-breakpoint
CREATE INDEX `mailMessages_by_mailbox_seq` ON `mailMessages` (`mailboxId`,`seq`);