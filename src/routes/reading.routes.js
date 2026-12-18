import { Router } from 'express';
import { listReadingsHandler } from '../controllers/sensorReading.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import { listReadingsQuerySchema } from '../validations/reading.validation.js';

const router = Router();

router.use(authenticate);
router.use(authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD));

router.get('/', validate(listReadingsQuerySchema), listReadingsHandler);

export default router;
