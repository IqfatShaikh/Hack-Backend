import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  archiveNotification,
  createAnnouncement,
  getAnnouncementHistory,
  getNotificationById,
  getUnreadCount,
  getUserNotifications,
  markAllAsRead,
  markAsRead,
  previewAnnouncementRecipients,
} from '../services/notification.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * GET /api/v1/notifications
 */
export const listNotificationsHandler = asyncHandler(async (req, res) => {
  const result = await getUserNotifications({
    userId: req.user.id,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.NOTIFICATIONS_FETCHED,
    data: result,
  });
});

/**
 * GET /api/v1/notifications/unread-count
 */
export const getUnreadCountHandler = asyncHandler(async (req, res) => {
  const result = await getUnreadCount(req.user.id);

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.NOTIFICATION_UNREAD_COUNT_FETCHED,
    data: result,
  });
});

/**
 * GET /api/v1/notifications/:id
 */
export const getNotificationByIdHandler = asyncHandler(async (req, res) => {
  const notification = await getNotificationById({
    userId: req.user.id,
    notificationId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.NOTIFICATION_FETCHED,
    data: { notification },
  });
});

/**
 * PATCH /api/v1/notifications/:id/read
 */
export const markNotificationReadHandler = asyncHandler(async (req, res) => {
  const notification = await markAsRead({
    userId: req.user.id,
    notificationId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.NOTIFICATION_MARKED_READ,
    data: { notification },
  });
});

/**
 * PATCH /api/v1/notifications/read-all
 */
export const markAllReadHandler = asyncHandler(async (req, res) => {
  const result = await markAllAsRead(req.user.id);

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.NOTIFICATIONS_MARKED_ALL_READ,
    data: result,
  });
});

/**
 * DELETE /api/v1/notifications/:id
 */
export const archiveNotificationHandler = asyncHandler(async (req, res) => {
  const notification = await archiveNotification({
    userId: req.user.id,
    notificationId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.NOTIFICATION_ARCHIVED,
    data: { notification },
  });
});

/**
 * POST /api/v1/notifications/announcements
 */
export const createAnnouncementHandler = asyncHandler(async (req, res) => {
  const { title, message, targetAudience, roles, localityIds, previewOnly } = req.body;

  if (previewOnly) {
    const preview = await previewAnnouncementRecipients({
      targetAudience,
      roles,
      localityIds,
    });

    return sendSuccess(res, {
      statusCode: HTTP_STATUS.OK,
      message: API_MESSAGES.ANNOUNCEMENT_PREVIEWED,
      data: preview,
    });
  }

  const announcement = await createAnnouncement({
    adminId: req.user.id,
    title,
    message,
    targetAudience,
    roles,
    localityIds,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.ANNOUNCEMENT_CREATED,
    data: { announcement },
  });
});

/**
 * GET /api/v1/notifications/announcements
 */
export const listAnnouncementsHandler = asyncHandler(async (req, res) => {
  const result = await getAnnouncementHistory({
    page: req.query.page,
    limit: req.query.limit,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.ANNOUNCEMENTS_FETCHED,
    data: result,
  });
});
