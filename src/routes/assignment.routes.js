import { Router } from 'express';
import {
  getAssignmentByIdHandler,
  getAssignmentsHandler,
  submitInspectionHandler,
  updateAssignmentStatusHandler,
} from '../controllers/assignment.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles, authorizeTaskAccess } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  assignmentIdSchema,
  listAssignmentsQuerySchema,
  submitInspectionSchema,
  updateAssignmentStatusSchema,
} from '../validations/assignment.validation.js';

const router = Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD, ROLES.GROUND_TEAM));

router.get('/', validate(listAssignmentsQuerySchema), getAssignmentsHandler);

router.get(
  '/:id',
  validate(assignmentIdSchema),
  authorizeTaskAccess,
  getAssignmentByIdHandler
);

router.patch(
  '/:id/status',
  validate(updateAssignmentStatusSchema),
  authorizeTaskAccess,
  updateAssignmentStatusHandler
);

router.post(
  '/:id/inspection',
  validate(submitInspectionSchema),
  authorizeTaskAccess,
  submitInspectionHandler
);

export default router;
