import { Router } from 'express';
import {
  addComplaintFollowUpHandler,
  createPublicComplaintHandler,
  getAuthoritiesHandler,
  getMyPublicComplaintsHandler,
  getPublicComplaintByIdHandler,
  updateComplaintReferenceHandler,
  updateComplaintStatusHandler,
} from '../controllers/publicComplaint.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  addComplaintFollowUpSchema,
  complaintIdParamSchema,
  createPublicComplaintSchema,
  listMyComplaintsQuerySchema,
  updateComplaintReferenceSchema,
  updateComplaintStatusSchema,
} from '../validations/publicComplaint.validation.js';

const router = Router();

router.use(authenticate);

// Official authority channel directory (must precede /:id)
router.get('/authorities', getAuthoritiesHandler);
router.get('/my', validate(listMyComplaintsQuerySchema), getMyPublicComplaintsHandler);

router.post(
  '/',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(createPublicComplaintSchema),
  createPublicComplaintHandler
);
router.get('/:id', validate(complaintIdParamSchema), getPublicComplaintByIdHandler);
router.patch(
  '/:id/reference',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(updateComplaintReferenceSchema),
  updateComplaintReferenceHandler
);
router.patch(
  '/:id/follow-up',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(addComplaintFollowUpSchema),
  addComplaintFollowUpHandler
);
router.patch(
  '/:id/status',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(updateComplaintStatusSchema),
  updateComplaintStatusHandler
);

export default router;
