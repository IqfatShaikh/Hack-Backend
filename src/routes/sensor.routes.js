import { Router } from 'express';
import {
  createSensorHandler,
  getSensorByIdHandler,
  getSensorHealthHandler,
  getSensorHealthSummaryHandler,
  listSensorsHandler,
  rotateDeviceTokenHandler,
  updateSensorHandler,
  updateSensorStatusHandler,
  upsertThresholdHandler,
} from '../controllers/sensor.controller.js';
import {
  getLatestSensorReadingHandler,
  getSensorReadingsHandler,
} from '../controllers/sensorReading.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import { sensorReadingsQuerySchema } from '../validations/reading.validation.js';
import {
  createSensorSchema,
  listSensorsQuerySchema,
  sensorIdParamSchema,
  updateSensorSchema,
  updateSensorStatusSchema,
  upsertThresholdSchema,
} from '../validations/sensor.validation.js';

const router = Router();

router.use(authenticate);

// System-wide health summary (static path must precede /:id)
router.get('/health/summary', authorizeRoles(ROLES.ADMIN), getSensorHealthSummaryHandler);

// Sensor management (Admin writes; Admin & Locality Head scoped reads)
router.post('/', authorizeRoles(ROLES.ADMIN), validate(createSensorSchema), createSensorHandler);
router.get(
  '/',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(listSensorsQuerySchema),
  listSensorsHandler
);

router.get(
  '/:id',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(sensorIdParamSchema),
  getSensorByIdHandler
);
router.patch(
  '/:id',
  authorizeRoles(ROLES.ADMIN),
  validate(updateSensorSchema),
  updateSensorHandler
);
router.patch(
  '/:id/status',
  authorizeRoles(ROLES.ADMIN),
  validate(updateSensorStatusSchema),
  updateSensorStatusHandler
);
router.post(
  '/:id/rotate-token',
  authorizeRoles(ROLES.ADMIN),
  validate(sensorIdParamSchema),
  rotateDeviceTokenHandler
);
router.put(
  '/:id/thresholds',
  authorizeRoles(ROLES.ADMIN),
  validate(upsertThresholdSchema),
  upsertThresholdHandler
);

// Sensor readings & connectivity health
router.get(
  '/:id/readings',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(sensorReadingsQuerySchema),
  getSensorReadingsHandler
);
router.get(
  '/:id/latest',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(sensorIdParamSchema),
  getLatestSensorReadingHandler
);
router.get(
  '/:id/health',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(sensorIdParamSchema),
  getSensorHealthHandler
);

export default router;
