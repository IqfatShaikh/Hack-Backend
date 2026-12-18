-- Phase 7: Hardware & IoT Sensor Integration (Additive Migration, Preserves All Existing Records)

-- 1. Extend SensorDevice with sensorType, deviceStatus, unit, tank dimensions, and lastSeenAt
ALTER TABLE `sensor_devices`
  ADD COLUMN `sensor_type` ENUM('WATER_FLOW', 'WATER_LEVEL', 'WATER_QUALITY', 'MULTI_PARAMETER') NOT NULL DEFAULT 'MULTI_PARAMETER' AFTER `locality_id`,
  ADD COLUMN `device_status` ENUM('ACTIVE', 'INACTIVE', 'MAINTENANCE') NOT NULL DEFAULT 'ACTIVE' AFTER `sensor_type`,
  ADD COLUMN `default_unit` VARCHAR(30) NULL AFTER `longitude`,
  ADD COLUMN `tank_height_cm` DECIMAL(10, 2) NULL AFTER `default_unit`,
  ADD COLUMN `tank_capacity_liters` DECIMAL(12, 2) NULL AFTER `tank_height_cm`,
  ADD COLUMN `last_seen_at` DATETIME(3) NULL AFTER `tank_capacity_liters`;

CREATE INDEX `idx_sensor_devices_locality_status`
  ON `sensor_devices`(`locality_id`, `device_status`);

-- 2. Extend ReadingSource enum cleanly (preserving MQTT, HTTP_WEBHOOK, MANUAL_CALIBRATION, SIMULATOR) and add idempotencyKey
ALTER TABLE `sensor_readings`
  MODIFY COLUMN `source` ENUM('MQTT', 'HTTP_WEBHOOK', 'MANUAL_CALIBRATION', 'SIMULATOR', 'ACTUAL', 'SIMULATED') NOT NULL DEFAULT 'MQTT',
  ADD COLUMN `idempotency_key` VARCHAR(100) NULL AFTER `source`;

CREATE UNIQUE INDEX `sensor_readings_idempotency_key_key`
  ON `sensor_readings`(`idempotency_key`);

-- 3. Create SensorThreshold table
CREATE TABLE `sensor_thresholds` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `device_id` INTEGER NOT NULL,
  `parameter` ENUM('PH', 'TURBIDITY', 'TDS', 'CHLORINE', 'FLOW_RATE', 'PRESSURE', 'WATER_LEVEL', 'TEMPERATURE', 'DISSOLVED_OXYGEN') NOT NULL,
  `unit` VARCHAR(30) NOT NULL,
  `min_warning` DECIMAL(12, 4) NULL,
  `max_warning` DECIMAL(12, 4) NULL,
  `min_critical` DECIMAL(12, 4) NULL,
  `max_critical` DECIMAL(12, 4) NULL,
  `max_delta` DECIMAL(12, 4) NULL,
  `continuous_minutes` INTEGER NULL,
  `is_active` BOOLEAN NOT NULL DEFAULT true,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `uq_sensor_thresholds_device_param`(`device_id`, `parameter`),
  INDEX `idx_sensor_thresholds_device_active`(`device_id`, `is_active`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sensor_thresholds`
  ADD CONSTRAINT `sensor_thresholds_device_id_fkey`
  FOREIGN KEY (`device_id`) REFERENCES `sensor_devices`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Create SensorAlert table
CREATE TABLE `sensor_alerts` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `device_id` INTEGER NOT NULL,
  `locality_id` INTEGER NOT NULL,
  `parameter` ENUM('PH', 'TURBIDITY', 'TDS', 'CHLORINE', 'FLOW_RATE', 'PRESSURE', 'WATER_LEVEL', 'TEMPERATURE', 'DISSOLVED_OXYGEN') NOT NULL,
  `latest_reading_id` INTEGER NULL,
  `severity` ENUM('WARNING', 'CRITICAL') NOT NULL,
  `status` ENUM('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED') NOT NULL DEFAULT 'ACTIVE',
  `title` VARCHAR(180) NOT NULL,
  `message` TEXT NOT NULL,
  `observed_value` DECIMAL(12, 4) NOT NULL,
  `threshold_value` DECIMAL(12, 4) NOT NULL,
  `unit` VARCHAR(30) NOT NULL,
  `occurrence_count` INTEGER NOT NULL DEFAULT 1,
  `first_detected_at` DATETIME(3) NOT NULL,
  `last_detected_at` DATETIME(3) NOT NULL,
  `acknowledged_by_id` INTEGER NULL,
  `acknowledged_at` DATETIME(3) NULL,
  `resolved_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  INDEX `idx_sensor_alerts_device_param_status`(`device_id`, `parameter`, `status`),
  INDEX `idx_sensor_alerts_locality_status_time`(`locality_id`, `status`, `last_detected_at`),
  INDEX `idx_sensor_alerts_latest_reading`(`latest_reading_id`),
  INDEX `idx_sensor_alerts_acknowledged_by`(`acknowledged_by_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sensor_alerts`
  ADD CONSTRAINT `sensor_alerts_device_id_fkey`
  FOREIGN KEY (`device_id`) REFERENCES `sensor_devices`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sensor_alerts`
  ADD CONSTRAINT `sensor_alerts_locality_id_fkey`
  FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sensor_alerts`
  ADD CONSTRAINT `sensor_alerts_latest_reading_id_fkey`
  FOREIGN KEY (`latest_reading_id`) REFERENCES `sensor_readings`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `sensor_alerts`
  ADD CONSTRAINT `sensor_alerts_acknowledged_by_id_fkey`
  FOREIGN KEY (`acknowledged_by_id`) REFERENCES `users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
