import { Router } from 'express';
import {
  assignHeadHandler,
  createLocalityHandler,
  getLocalities,
  getLocality,
  updateLocalityHandler,
} from '../controllers/locality.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeLocalityScope, authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  assignLocalityHeadSchema,
  createLocalitySchema,
  listLocalitiesQuerySchema,
  localityIdParamSchema,
  updateLocalitySchema,
} from '../validations/locality.validation.js';

const router = Router();

router.use(authenticate);

// Scoped locality listing & creation
router.get('/', validate(listLocalitiesQuerySchema), getLocalities);
router.post('/', authorizeRoles(ROLES.ADMIN), validate(createLocalitySchema), createLocalityHandler);

// Single locality lookup (Admin: any; others: own assigned/headed locality only)
router.get(
  '/:id',
  validate(localityIdParamSchema),
  authorizeLocalityScope((req) => req.params.id),
  getLocality
);

// Admin-only locality management
router.patch(
  '/:id',
  authorizeRoles(ROLES.ADMIN),
  validate(updateLocalitySchema),
  updateLocalityHandler
);
router.patch(
  '/:id/assign-head',
  authorizeRoles(ROLES.ADMIN),
  validate(assignLocalityHeadSchema),
  assignHeadHandler
);

export default router;
