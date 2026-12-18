import { Router } from 'express';
import {
  monitoringActiveAlertsHandler,
  monitoringActivityHandler,
  monitoringLatestSensorsHandler,
  monitoringLocalityHandler,
  monitoringOverviewHandler,
} from '../controllers/monitoring.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  monitoringLocalityParamSchema,
  monitoringQuerySchema,
} from '../validations/monitoring.validation.js';

const router = Router();

router.use(authenticate);

router.get(
  '/overview',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD, ROLES.CITIZEN),
  validate(monitoringQuerySchema),
  monitoringOverviewHandler
);

router.get(
  '/sensors/latest',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(monitoringQuerySchema),
  monitoringLatestSensorsHandler
);

router.get(
  '/alerts/active',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(monitoringQuerySchema),
  monitoringActiveAlertsHandler
);

router.get(
  '/activity',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(monitoringQuerySchema),
  monitoringActivityHandler
);

router.get(
  '/localities/:localityId',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(monitoringLocalityParamSchema),
  monitoringLocalityHandler
);

export default router;
