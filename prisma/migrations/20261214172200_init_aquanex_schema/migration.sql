-- CreateTable
CREATE TABLE `users` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(120) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `phone` VARCHAR(20) NULL,
    `role` ENUM('ADMIN', 'LOCALITY_HEAD', 'GROUND_TEAM', 'CITIZEN') NOT NULL DEFAULT 'CITIZEN',
    `locality_id` INTEGER NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_email_key`(`email`),
    UNIQUE INDEX `users_phone_key`(`phone`),
    INDEX `idx_users_locality_id`(`locality_id`),
    INDEX `idx_users_role`(`role`),
    INDEX `idx_users_is_active`(`is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `localities` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(120) NOT NULL,
    `description` TEXT NULL,
    `locality_head_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `localities_name_key`(`name`),
    INDEX `idx_localities_head_id`(`locality_head_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `incidents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `reporter_id` INTEGER NOT NULL,
    `locality_id` INTEGER NOT NULL,
    `category` ENUM('PIPE_LEAK', 'WATER_CONTAMINATION', 'LOW_PRESSURE', 'NO_WATER_SUPPLY', 'OVERFLOW', 'SEWAGE_MIXING', 'SENSOR_ANOMALY', 'OTHER') NOT NULL,
    `description` TEXT NOT NULL,
    `latitude` DECIMAL(10, 7) NOT NULL,
    `longitude` DECIMAL(10, 7) NOT NULL,
    `address` VARCHAR(255) NOT NULL,
    `source` ENUM('CITIZEN_APP', 'IOT_SENSOR', 'AI_DETECTION', 'FIELD_TEAM', 'HELPLINE') NOT NULL DEFAULT 'CITIZEN_APP',
    `priority` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'MEDIUM',
    `status` ENUM('REPORTED', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED') NOT NULL DEFAULT 'REPORTED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_incidents_locality_status`(`locality_id`, `status`),
    INDEX `idx_incidents_reporter_id`(`reporter_id`),
    INDEX `idx_incidents_priority_status`(`priority`, `status`),
    INDEX `idx_incidents_created_at`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `incident_media` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `incident_id` INTEGER NOT NULL,
    `media_url` VARCHAR(500) NOT NULL,
    `media_type` ENUM('IMAGE', 'VIDEO', 'DOCUMENT') NOT NULL DEFAULT 'IMAGE',
    `mime_type` VARCHAR(100) NULL,
    `file_size_bytes` INTEGER NULL,
    `uploaded_by_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_incident_media_incident_id`(`incident_id`),
    INDEX `idx_incident_media_uploaded_by`(`uploaded_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sensor_devices` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `device_name` VARCHAR(120) NOT NULL,
    `device_token_hash` VARCHAR(255) NOT NULL,
    `asset_id` VARCHAR(80) NOT NULL,
    `locality_id` INTEGER NOT NULL,
    `latitude` DECIMAL(10, 7) NOT NULL,
    `longitude` DECIMAL(10, 7) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sensor_devices_device_token_hash_key`(`device_token_hash`),
    UNIQUE INDEX `sensor_devices_asset_id_key`(`asset_id`),
    INDEX `idx_sensor_devices_locality_active`(`locality_id`, `is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sensor_readings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `device_id` INTEGER NOT NULL,
    `parameter` ENUM('PH', 'TURBIDITY', 'TDS', 'CHLORINE', 'FLOW_RATE', 'PRESSURE', 'WATER_LEVEL', 'TEMPERATURE', 'DISSOLVED_OXYGEN') NOT NULL,
    `value` DECIMAL(12, 4) NOT NULL,
    `unit` VARCHAR(30) NOT NULL,
    `recorded_at` DATETIME(3) NOT NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `source` ENUM('MQTT', 'HTTP_WEBHOOK', 'MANUAL_CALIBRATION', 'SIMULATOR') NOT NULL DEFAULT 'MQTT',

    INDEX `idx_sensor_readings_device_param_time`(`device_id`, `parameter`, `recorded_at`),
    INDEX `idx_sensor_readings_recorded_at`(`recorded_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `assignments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `incident_id` INTEGER NOT NULL,
    `ground_team_id` INTEGER NOT NULL,
    `assigned_by` INTEGER NOT NULL,
    `task_status` ENUM('ASSIGNED', 'ACCEPTED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'ASSIGNED',
    `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,

    INDEX `idx_assignments_incident_id`(`incident_id`),
    INDEX `idx_assignments_team_status`(`ground_team_id`, `task_status`),
    INDEX `idx_assignments_assigned_by`(`assigned_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tanker_resources` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tanker_name` VARCHAR(120) NOT NULL,
    `capacity` DECIMAL(10, 2) NOT NULL,
    `tanker_type` ENUM('POTABLE', 'NON_POTABLE', 'EMERGENCY', 'INDUSTRIAL') NOT NULL DEFAULT 'POTABLE',
    `locality_id` INTEGER NOT NULL,
    `availability_status` ENUM('AVAILABLE', 'DISPATCHED', 'MAINTENANCE', 'INACTIVE') NOT NULL DEFAULT 'AVAILABLE',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `tanker_resources_tanker_name_key`(`tanker_name`),
    INDEX `idx_tanker_resources_locality_status`(`locality_id`, `availability_status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tanker_bookings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `citizen_id` INTEGER NOT NULL,
    `locality_id` INTEGER NOT NULL,
    `delivery_address` VARCHAR(255) NOT NULL,
    `latitude` DECIMAL(10, 7) NOT NULL,
    `longitude` DECIMAL(10, 7) NOT NULL,
    `requested_date` DATE NOT NULL,
    `requested_time` TIME(0) NOT NULL,
    `quantity` DECIMAL(10, 2) NOT NULL,
    `reason` TEXT NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `allocated_tanker_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_tanker_bookings_citizen_status`(`citizen_id`, `status`),
    INDEX `idx_tanker_bookings_locality_date_status`(`locality_id`, `requested_date`, `status`),
    INDEX `idx_tanker_bookings_allocated_tanker`(`allocated_tanker_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `recipient_id` INTEGER NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `message` TEXT NOT NULL,
    `event_type` ENUM('INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED', 'ASSIGNMENT_CREATED', 'ASSIGNMENT_UPDATED', 'TANKER_BOOKED', 'TANKER_DISPATCHED', 'TANKER_DELIVERED', 'SENSOR_ALERT', 'SYSTEM') NOT NULL,
    `related_record_id` INTEGER NULL,
    `is_read` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_notifications_recipient_read_time`(`recipient_id`, `is_read`, `created_at`),
    INDEX `idx_notifications_event_record`(`event_type`, `related_record_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `status_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `record_type` ENUM('INCIDENT', 'ASSIGNMENT', 'TANKER_BOOKING', 'TANKER_RESOURCE') NOT NULL,
    `record_id` INTEGER NOT NULL,
    `old_status` VARCHAR(60) NULL,
    `new_status` VARCHAR(60) NOT NULL,
    `changed_by` INTEGER NOT NULL,
    `note` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_status_history_record_time`(`record_type`, `record_id`, `created_at`),
    INDEX `idx_status_history_changed_by`(`changed_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `refresh_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `token_hash` VARCHAR(255) NOT NULL,
    `user_agent` VARCHAR(255) NULL,
    `ip_address` VARCHAR(45) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `refresh_tokens_token_hash_key`(`token_hash`),
    INDEX `idx_refresh_tokens_user_revoked`(`user_id`, `revoked_at`),
    INDEX `idx_refresh_tokens_expires_at`(`expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_locality_id_fkey` FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `localities` ADD CONSTRAINT `localities_locality_head_id_fkey` FOREIGN KEY (`locality_head_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `incidents` ADD CONSTRAINT `incidents_reporter_id_fkey` FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `incidents` ADD CONSTRAINT `incidents_locality_id_fkey` FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `incident_media` ADD CONSTRAINT `incident_media_incident_id_fkey` FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `incident_media` ADD CONSTRAINT `incident_media_uploaded_by_id_fkey` FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sensor_devices` ADD CONSTRAINT `sensor_devices_locality_id_fkey` FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sensor_readings` ADD CONSTRAINT `sensor_readings_device_id_fkey` FOREIGN KEY (`device_id`) REFERENCES `sensor_devices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `assignments` ADD CONSTRAINT `assignments_incident_id_fkey` FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `assignments` ADD CONSTRAINT `assignments_ground_team_id_fkey` FOREIGN KEY (`ground_team_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `assignments` ADD CONSTRAINT `assignments_assigned_by_fkey` FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tanker_resources` ADD CONSTRAINT `tanker_resources_locality_id_fkey` FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tanker_bookings` ADD CONSTRAINT `tanker_bookings_citizen_id_fkey` FOREIGN KEY (`citizen_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tanker_bookings` ADD CONSTRAINT `tanker_bookings_locality_id_fkey` FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tanker_bookings` ADD CONSTRAINT `tanker_bookings_allocated_tanker_id_fkey` FOREIGN KEY (`allocated_tanker_id`) REFERENCES `tanker_resources`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_recipient_id_fkey` FOREIGN KEY (`recipient_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `status_history` ADD CONSTRAINT `status_history_changed_by_fkey` FOREIGN KEY (`changed_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
