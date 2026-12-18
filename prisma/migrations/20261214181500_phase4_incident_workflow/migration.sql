-- Phase 4: Leakage & Damaged Pipe Management Schema Migration (Preserves Existing Records)

-- 1. Expand IncidentCategory enum to explicitly include DAMAGED_PIPELINE
ALTER TABLE `incidents`
  MODIFY COLUMN `category` ENUM(
    'PIPE_LEAK',
    'DAMAGED_PIPELINE',
    'WATER_CONTAMINATION',
    'LOW_PRESSURE',
    'NO_WATER_SUPPLY',
    'OVERFLOW',
    'SEWAGE_MIXING',
    'SENSOR_ANOMALY',
    'OTHER'
  ) NOT NULL;

-- 2. Safely transition IncidentStatus enum while preserving existing rows
ALTER TABLE `incidents`
  MODIFY COLUMN `status` ENUM(
    'REPORTED',
    'VERIFIED',
    'SUBMITTED',
    'UNDER_REVIEW',
    'ASSIGNED',
    'IN_PROGRESS',
    'AWAITING_VERIFICATION',
    'RESOLVED',
    'CLOSED',
    'REJECTED',
    'DUPLICATE'
  ) NOT NULL DEFAULT 'SUBMITTED';

UPDATE `incidents` SET `status` = 'SUBMITTED' WHERE `status` = 'REPORTED';
UPDATE `incidents` SET `status` = 'UNDER_REVIEW' WHERE `status` = 'VERIFIED';

UPDATE `status_history` SET `old_status` = 'SUBMITTED' WHERE `record_type` = 'INCIDENT' AND `old_status` = 'REPORTED';
UPDATE `status_history` SET `new_status` = 'SUBMITTED' WHERE `record_type` = 'INCIDENT' AND `new_status` = 'REPORTED';
UPDATE `status_history` SET `old_status` = 'UNDER_REVIEW' WHERE `record_type` = 'INCIDENT' AND `old_status` = 'VERIFIED';
UPDATE `status_history` SET `new_status` = 'UNDER_REVIEW' WHERE `record_type` = 'INCIDENT' AND `new_status` = 'VERIFIED';

ALTER TABLE `incidents`
  MODIFY COLUMN `status` ENUM(
    'SUBMITTED',
    'UNDER_REVIEW',
    'ASSIGNED',
    'IN_PROGRESS',
    'AWAITING_VERIFICATION',
    'RESOLVED',
    'CLOSED',
    'REJECTED',
    'DUPLICATE'
  ) NOT NULL DEFAULT 'SUBMITTED';

-- 3. Add locationSource, internalNotes, and duplicateOfId to incidents
ALTER TABLE `incidents`
  ADD COLUMN `location_source` ENUM('GPS', 'MANUAL') NOT NULL DEFAULT 'GPS' AFTER `address`,
  ADD COLUMN `internal_notes` TEXT NULL AFTER `status`,
  ADD COLUMN `duplicate_of_id` INTEGER NULL AFTER `internal_notes`;

CREATE INDEX `idx_incidents_duplicate_of` ON `incidents`(`duplicate_of_id`);

ALTER TABLE `incidents`
  ADD CONSTRAINT `incidents_duplicate_of_id_fkey`
  FOREIGN KEY (`duplicate_of_id`) REFERENCES `incidents`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Add Cloudinary publicId and evidenceStage to incident_media
ALTER TABLE `incident_media`
  ADD COLUMN `public_id` VARCHAR(255) NULL AFTER `media_url`,
  ADD COLUMN `evidence_stage` VARCHAR(40) NULL AFTER `file_size_bytes`;

-- 5. Add field inspection and repair completion columns to assignments
ALTER TABLE `assignments`
  ADD COLUMN `inspection_notes` TEXT NULL AFTER `task_status`,
  ADD COLUMN `repair_summary` TEXT NULL AFTER `inspection_notes`,
  ADD COLUMN `inspected_at` DATETIME(3) NULL AFTER `repair_summary`;
