-- AlterTable
ALTER TABLE `sensor_alerts` ADD COLUMN `anomaly_type` VARCHAR(60) NULL,
    ADD COLUMN `human_review_status` VARCHAR(40) NULL,
    ADD COLUMN `review_note` TEXT NULL,
    ADD COLUMN `reviewed_at` DATETIME(3) NULL,
    ADD COLUMN `reviewed_by_id` INTEGER NULL,
    ADD COLUMN `suggested_incident_id` INTEGER NULL;

-- CreateTable
CREATE TABLE `ai_risk_analyses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `analysis_scope` ENUM('INCIDENT', 'SENSOR_PATTERN') NOT NULL DEFAULT 'INCIDENT',
    `incident_id` INTEGER NULL,
    `sensor_device_id` INTEGER NULL,
    `sensor_alert_id` INTEGER NULL,
    `requested_by_id` INTEGER NULL,
    `suggested_category` ENUM('PIPE_LEAK', 'DAMAGED_PIPELINE', 'WATER_CONTAMINATION', 'LOW_PRESSURE', 'NO_WATER_SUPPLY', 'OVERFLOW', 'SEWAGE_MIXING', 'SENSOR_ANOMALY', 'OTHER') NULL,
    `risk_score` INTEGER NOT NULL,
    `risk_level` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL,
    `suggested_priority` VARCHAR(30) NOT NULL,
    `summary` TEXT NOT NULL,
    `recommendation` TEXT NOT NULL,
    `supporting_context` JSON NULL,
    `model_name` VARCHAR(80) NOT NULL,
    `provider_status` VARCHAR(40) NOT NULL,
    `review_status` ENUM('PENDING', 'ACCEPTED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `reviewed_by_id` INTEGER NULL,
    `review_note` TEXT NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_ai_analyses_incident_time`(`incident_id`, `created_at`),
    INDEX `idx_ai_analyses_sensor_time`(`sensor_device_id`, `created_at`),
    INDEX `idx_ai_analyses_review_risk`(`review_status`, `risk_level`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `public_complaints` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `incident_id` INTEGER NULL,
    `citizen_id` INTEGER NOT NULL,
    `locality_id` INTEGER NULL,
    `authority_code` VARCHAR(60) NOT NULL,
    `authority_name` VARCHAR(180) NOT NULL,
    `official_channel_url` VARCHAR(500) NOT NULL,
    `external_reference_number` VARCHAR(120) NULL,
    `submission_status` ENUM('NOT_SUBMITTED', 'SUBMITTED', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED') NOT NULL DEFAULT 'NOT_SUBMITTED',
    `submitted_at` DATETIME(3) NULL,
    `last_follow_up_at` DATETIME(3) NULL,
    `remarks` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_public_complaints_citizen_status`(`citizen_id`, `submission_status`),
    INDEX `idx_public_complaints_incident`(`incident_id`),
    INDEX `idx_public_complaints_locality`(`locality_id`),
    UNIQUE INDEX `uq_public_complaints_authority_ref`(`authority_code`, `external_reference_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `voice_conversations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `session_token_id` VARCHAR(80) NOT NULL,
    `user_id` INTEGER NOT NULL,
    `user_role` ENUM('ADMIN', 'LOCALITY_HEAD', 'GROUND_TEAM', 'CITIZEN') NOT NULL,
    `locality_id` INTEGER NULL,
    `language` VARCHAR(16) NOT NULL DEFAULT 'en',
    `status` ENUM('ACTIVE', 'ENDED', 'EXPIRED') NOT NULL DEFAULT 'ACTIVE',
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ended_at` DATETIME(3) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `voice_conversations_session_token_id_key`(`session_token_id`),
    INDEX `idx_voice_conv_user_status_time`(`user_id`, `status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `voice_messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `conversation_id` INTEGER NOT NULL,
    `sender` ENUM('USER', 'ASSISTANT', 'TOOL') NOT NULL,
    `input_mode` VARCHAR(20) NOT NULL DEFAULT 'VOICE',
    `transcript` TEXT NOT NULL,
    `tool_name` VARCHAR(80) NULL,
    `tool_status` VARCHAR(40) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_voice_msg_conv_time`(`conversation_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `idx_sensor_alerts_reviewed_by` ON `sensor_alerts`(`reviewed_by_id`);

-- CreateIndex
CREATE INDEX `idx_sensor_alerts_suggested_incident` ON `sensor_alerts`(`suggested_incident_id`);

-- AddForeignKey
ALTER TABLE `sensor_alerts` ADD CONSTRAINT `sensor_alerts_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sensor_alerts` ADD CONSTRAINT `sensor_alerts_suggested_incident_id_fkey` FOREIGN KEY (`suggested_incident_id`) REFERENCES `incidents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_risk_analyses` ADD CONSTRAINT `ai_risk_analyses_incident_id_fkey` FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_risk_analyses` ADD CONSTRAINT `ai_risk_analyses_sensor_device_id_fkey` FOREIGN KEY (`sensor_device_id`) REFERENCES `sensor_devices`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_risk_analyses` ADD CONSTRAINT `ai_risk_analyses_sensor_alert_id_fkey` FOREIGN KEY (`sensor_alert_id`) REFERENCES `sensor_alerts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_risk_analyses` ADD CONSTRAINT `ai_risk_analyses_requested_by_id_fkey` FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_risk_analyses` ADD CONSTRAINT `ai_risk_analyses_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `public_complaints` ADD CONSTRAINT `public_complaints_incident_id_fkey` FOREIGN KEY (`incident_id`) REFERENCES `incidents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `public_complaints` ADD CONSTRAINT `public_complaints_citizen_id_fkey` FOREIGN KEY (`citizen_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `public_complaints` ADD CONSTRAINT `public_complaints_locality_id_fkey` FOREIGN KEY (`locality_id`) REFERENCES `localities`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `voice_conversations` ADD CONSTRAINT `voice_conversations_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `voice_messages` ADD CONSTRAINT `voice_messages_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `voice_conversations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
