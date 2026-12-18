-- Phase 5: Add approved Ground Team delivery assignment foreign key on tanker_bookings

ALTER TABLE `tanker_bookings`
  ADD COLUMN `assigned_ground_team_id` INTEGER NULL AFTER `allocated_tanker_id`;

CREATE INDEX `idx_tanker_bookings_team_status`
  ON `tanker_bookings`(`assigned_ground_team_id`, `status`);

ALTER TABLE `tanker_bookings`
  ADD CONSTRAINT `tanker_bookings_assigned_ground_team_id_fkey`
  FOREIGN KEY (`assigned_ground_team_id`) REFERENCES `users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
