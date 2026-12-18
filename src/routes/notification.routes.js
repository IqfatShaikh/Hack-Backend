import { Router } from 'express';
import {
  archiveNotificationHandler,
  createAnnouncementHandler,
  getNotificationByIdHandler,
  getUnreadCountHandler,
  listAnnouncementsHandler,
  listNotificationsHandler,
  markAllReadHandler,
  markNotificationReadHandler,
} from '../controllers/notification.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  createAnnouncementSchema,
  listAnnouncementsQuerySchema,
  listNotificationsQuerySchema,
  notificationIdParamSchema,
} from '../validations/notification.validation.js';

const router = Router();

router.use(authenticate);

// Specific static paths must precede /:id routes
router.get('/unread-count', getUnreadCountHandler);
router.patch('/read-all', markAllReadHandler);

// Admin-only system announcements
router.post(
  '/announcements',
  authorizeRoles(ROLES.ADMIN),
  validate(createAnnouncementSchema),
  createAnnouncementHandler
);
router.get(
  '/announcements',
  authorizeRoles(ROLES.ADMIN),
  validate(listAnnouncementsQuerySchema),
  listAnnouncementsHandler
);

// Authenticated user notification listing & management
router.get('/', validate(listNotificationsQuerySchema), listNotificationsHandler);
router.get('/:id', validate(notificationIdParamSchema), getNotificationByIdHandler);
router.patch('/:id/read', validate(notificationIdParamSchema), markNotificationReadHandler);
router.delete('/:id', validate(notificationIdParamSchema), archiveNotificationHandler);

export default router;
