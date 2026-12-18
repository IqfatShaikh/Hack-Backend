import { Router } from 'express';
import {
  createUser,
  getLocalityUsers,
  getMyProfile,
  getMyTasks,
  getTaskById,
  getUser,
  getUsers,
  setUserRole,
  setUserStatus,
  updateMyProfileHandler,
  updateUser,
} from '../controllers/user.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import {
  authorizeLocalityScope,
  authorizeRoles,
  authorizeSelfOrRoles,
  authorizeTaskAccess,
  preventSelfPrivilegeChange,
} from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  adminCreateUserSchema,
  assignmentIdParamSchema,
  listUsersQuerySchema,
  localityIdParamSchema,
  updateMyProfileSchema,
  updateUserRoleSchema,
  updateUserSchema,
  updateUserStatusSchema,
  userIdParamSchema,
} from '../validations/user.validation.js';

const router = Router();

// All user/access management routes require authentication
router.use(authenticate);

// Authenticated user self-service profile (must precede /:id routes)
router.get('/me', getMyProfile);
router.patch(
  '/me',
  preventSelfPrivilegeChange,
  validate(updateMyProfileSchema),
  updateMyProfileHandler
);

// Ground Team task-scoped access
router.get('/me/tasks', authorizeRoles(ROLES.GROUND_TEAM), getMyTasks);
router.get(
  '/tasks/:assignmentId',
  validate(assignmentIdParamSchema),
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD, ROLES.GROUND_TEAM),
  authorizeTaskAccess,
  getTaskById
);

// Locality-scoped member directory
router.get(
  '/localities/:localityId/members',
  validate(localityIdParamSchema),
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  authorizeLocalityScope((req) => req.params.localityId),
  getLocalityUsers
);

// Controlled Admin user creation & role/locality-filtered listing
router.post('/', authorizeRoles(ROLES.ADMIN), validate(adminCreateUserSchema), createUser);
router.get(
  '/',
  validate(listUsersQuerySchema),
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  getUsers
);

// Account activation/deactivation & controlled role/user updates (Admin only)
router.patch(
  '/:id/status',
  authorizeRoles(ROLES.ADMIN),
  validate(updateUserStatusSchema),
  setUserStatus
);
router.patch(
  '/:id/role',
  authorizeRoles(ROLES.ADMIN),
  validate(updateUserRoleSchema),
  setUserRole
);
router.patch(
  '/:id',
  authorizeRoles(ROLES.ADMIN),
  validate(updateUserSchema),
  updateUser
);

// Single user lookup (self, locality head for own locality, or admin)
router.get(
  '/:id',
  validate(userIdParamSchema),
  authorizeSelfOrRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  getUser
);

export default router;
