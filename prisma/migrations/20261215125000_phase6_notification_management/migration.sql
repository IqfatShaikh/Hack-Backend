-- Phase 6: Advanced Notification Management (Additive Migration)

ALTER TABLE `notifications`
  ADD COLUMN `announcement_key` VARCHAR(64) NULL AFTER `related_record_id`,
  ADD COLUMN `created_by_id` INTEGER NULL AFTER `announcement_key`,
  ADD COLUMN `archived_at` DATETIME(3) NULL AFTER `is_read`;

CREATE INDEX `idx_notifications_recipient_archive_read_time`
  ON `notifications`(`recipient_id`, `archived_at`, `is_read`, `created_at`);

CREATE INDEX `idx_notifications_announcement_key`
  ON `notifications`(`announcement_key`, `created_at`);

ALTER TABLE `notifications`
  ADD CONSTRAINT `notifications_created_by_id_fkey`
  FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
