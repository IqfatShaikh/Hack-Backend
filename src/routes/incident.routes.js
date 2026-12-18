import { Router } from 'express';
import {
  assignIncidentHandler,
  createIncidentHandler,
  getIncidentHandler,
  getIncidentsHandler,
  getNearbyIncidentsHandler,
  updateIncidentHandler,
  updateIncidentStatusHandler,
  uploadIncidentMediaHandler,
  verifyIncidentMediaPermission,
} from '../controllers/incident.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { uploadIncidentMedia } from '../middlewares/upload.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  assignIncidentSchema,
  createIncidentSchema,
  incidentIdParamSchema,
  listIncidentsQuerySchema,
  nearbyIncidentsQuerySchema,
  updateIncidentSchema,
  updateIncidentStatusSchema,
  uploadMediaBodySchema,
} from '../validations/incident.validation.js';

const router = Router();

router.use(authenticate);

// Incident reporting & listing (role-scoped inside service; static /nearby must precede /:id)
router.get('/nearby', validate(nearbyIncidentsQuerySchema), getNearbyIncidentsHandler);
router.post(
  '/',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(createIncidentSchema),
  createIncidentHandler
);
router.get('/', validate(listIncidentsQuerySchema), getIncidentsHandler);
router.get('/:id', validate(incidentIdParamSchema), getIncidentHandler);
router.patch('/:id', validate(updateIncidentSchema), updateIncidentHandler);

// Controlled incident workflow status changes (Citizen blocked)
router.patch(
  '/:id/status',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD, ROLES.GROUND_TEAM),
  validate(updateIncidentStatusSchema),
  updateIncidentStatusHandler
);

// Ground team assignment (Locality Head for own locality, or Admin)
router.post(
  '/:id/assign',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(assignIncidentSchema),
  assignIncidentHandler
);

// Protected image & video evidence upload
router.post(
  '/:id/media',
  validate(incidentIdParamSchema),
  verifyIncidentMediaPermission,
  uploadIncidentMedia,
  validate(uploadMediaBodySchema),
  uploadIncidentMediaHandler
);

export default router;
