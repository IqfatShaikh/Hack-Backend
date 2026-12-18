import { Router } from 'express';
import {
  checkTankerAvailabilityHandler,
  createTankerHandler,
  getTankerByIdHandler,
  getTankersHandler,
  updateTankerHandler,
  updateTankerStatusHandler,
} from '../controllers/tanker.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  checkTankerAvailabilityQuerySchema,
  createTankerSchema,
  listTankersQuerySchema,
  tankerIdParamSchema,
  updateTankerSchema,
  updateTankerStatusSchema,
} from '../validations/tanker.validation.js';

const router = Router();

router.use(authenticate);

// Check available tankers (specific path must precede /:id)
router.get(
  '/availability',
  validate(checkTankerAvailabilityQuerySchema),
  checkTankerAvailabilityHandler
);

// Tanker fleet management
router.post('/', authorizeRoles(ROLES.ADMIN), validate(createTankerSchema), createTankerHandler);
router.get(
  '/',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(listTankersQuerySchema),
  getTankersHandler
);
router.get(
  '/:id',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(tankerIdParamSchema),
  getTankerByIdHandler
);
router.patch(
  '/:id',
  authorizeRoles(ROLES.ADMIN),
  validate(updateTankerSchema),
  updateTankerHandler
);
router.patch(
  '/:id/status',
  authorizeRoles(ROLES.ADMIN),
  validate(updateTankerStatusSchema),
  updateTankerStatusHandler
);

export default router;
