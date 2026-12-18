import { Router } from 'express';
import {
  acknowledgeSensorAlertHandler,
  getSensorAlertByIdHandler,
  getSuggestedIncidentsForAlertHandler,
  listSensorAlertsHandler,
  reviewSensorAlertAnomalyHandler,
} from '../controllers/sensorReading.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  alertIdParamSchema,
  listAlertsQuerySchema,
  reviewSensorAlertSchema,
} from '../validations/reading.validation.js';

const router = Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD));

router.get('/anomalies/history', validate(listAlertsQuerySchema), listSensorAlertsHandler);
router.get('/', validate(listAlertsQuerySchema), listSensorAlertsHandler);
router.get('/:id', validate(alertIdParamSchema), getSensorAlertByIdHandler);
router.get('/:id/suggested-incidents', validate(alertIdParamSchema), getSuggestedIncidentsForAlertHandler);
router.patch('/:id/acknowledge', validate(alertIdParamSchema), acknowledgeSensorAlertHandler);
router.patch('/:id/review', validate(reviewSensorAlertSchema), reviewSensorAlertAnomalyHandler);

export default router;
