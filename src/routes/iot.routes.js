import { Router } from 'express';
import {
  ingestDeviceReadingHandler,
  simulateReadingHandler,
} from '../controllers/sensorReading.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import {
  authenticateDevice,
  iotDeviceRateLimit,
} from '../middlewares/deviceAuth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  ingestDeviceReadingSchema,
  simulateReadingSchema,
} from '../validations/reading.validation.js';

const router = Router();

// Authenticated physical ESP32 / IoT device ingestion
router.post(
  '/readings',
  authenticateDevice,
  iotDeviceRateLimit,
  validate(ingestDeviceReadingSchema),
  ingestDeviceReadingHandler
);

// Admin-authorized controlled simulation ingestion (explicitly labeled SIMULATED/SIMULATOR)
router.post(
  '/readings/simulate',
  authenticate,
  authorizeRoles(ROLES.ADMIN),
  validate(simulateReadingSchema),
  simulateReadingHandler
);

export default router;
