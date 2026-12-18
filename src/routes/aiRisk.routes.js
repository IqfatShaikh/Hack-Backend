import { Router } from 'express';
import {
  analyzeIncidentHandler,
  analyzeSensorHandler,
  getIncidentAnalysisHandler,
  listAiAnalysesHandler,
  reviewAiAnalysisHandler,
} from '../controllers/aiRisk.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  incidentAnalysisParamSchema,
  listAnalysesQuerySchema,
  reviewAnalysisSchema,
  sensorAnalysisParamSchema,
} from '../validations/aiRisk.validation.js';

const router = Router();

router.use(authenticate);

router.post(
  '/incidents/:incidentId/analyze',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(incidentAnalysisParamSchema),
  analyzeIncidentHandler
);

router.get(
  '/incidents/:incidentId/analysis',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(incidentAnalysisParamSchema),
  getIncidentAnalysisHandler
);

router.post(
  '/sensors/:sensorId/analyze',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(sensorAnalysisParamSchema),
  analyzeSensorHandler
);

router.get(
  '/analyses',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(listAnalysesQuerySchema),
  listAiAnalysesHandler
);

router.patch(
  '/analyses/:analysisId/review',
  authorizeRoles(ROLES.ADMIN),
  validate(reviewAnalysisSchema),
  reviewAiAnalysisHandler
);

export default router;
