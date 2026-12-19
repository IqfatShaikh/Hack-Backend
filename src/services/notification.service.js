import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import {
  ANNOUNCEMENT_TARGET_AUDIENCE,
  NOTIFICATION_EVENT_TYPE,
  NOTIFICATION_EVENT_TYPES,
  NOTIFICATION_PAGINATION,
} from '../constants/notifications.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';
import {
  COUNTER_COLLECTIONS,
  allocateSequenceIds,
  getNextSequenceId,
} from '../utils/idGenerator.js';

const NOTIFICATION_SAFE_SELECT = {
  id: true,
  recipientId: true,
  title: true,
  message: true,
  eventType: true,
  relatedRecordId: true,
  announcementKey: true,
  createdById: true,
  isRead: true,
  archivedAt: true,
  createdAt: true,
};

const validateNotificationPayload = ({ recipientId, title, message, eventType }) => {
  if (!Number.isInteger(recipientId) || recipientId <= 0) {
    throw ApiError.badRequest('Invalid notification recipientId');
  }
  if (typeof title !== 'string' || title.trim().length === 0) {
    throw ApiError.badRequest('Notification title is required');
  }
  if (typeof message !== 'string' || message.trim().length === 0) {
    throw ApiError.badRequest('Notification message is required');
  }
  if (!NOTIFICATION_EVENT_TYPES.includes(eventType)) {
    throw ApiError.badRequest(`Invalid notification eventType: ${eventType}`);
  }
};

/**
 * Creates a single notification using the provided Prisma client or transaction client.
 */
export const createNotification = async (
  {
    recipientId,
    title,
    message,
    eventType,
    relatedRecordId = null,
    createdById = null,
    announcementKey = null,
  },
  db = prisma
) => {
  validateNotificationPayload({ recipientId, title, message, eventType });

  const id = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.NOTIFICATIONS);

  return db.notification.create({
    data: {
      id,
      recipientId,
      title: title.trim().slice(0, 180),
      message: message.trim(),
      eventType,
      relatedRecordId: relatedRecordId ?? null,
      createdById: createdById ?? null,
      announcementKey: announcementKey ?? null,
      archivedAt: null,
    },
    select: NOTIFICATION_SAFE_SELECT,
  });
};

/**
 * Deduplicates recipientIds and inserts notifications in safe batches using the provided DB/transaction client.
 */
export const createBulkNotifications = async (
  {
    recipientIds,
    title,
    message,
    eventType,
    relatedRecordId = null,
    createdById = null,
    announcementKey = null,
  },
  db = prisma
) => {
  const uniqueIds = Array.from(
    new Set(
      (recipientIds || []).filter((id) => Number.isInteger(id) && id > 0)
    )
  );

  if (uniqueIds.length === 0) {
    return { count: 0 };
  }

  validateNotificationPayload({
    recipientId: uniqueIds[0],
    title,
    message,
    eventType,
  });

  const cleanTitle = title.trim().slice(0, 180);
  const cleanMessage = message.trim();
  const batchSize = NOTIFICATION_PAGINATION.BULK_BATCH_SIZE;
  const allocatedIds = await allocateSequenceIds(
    prisma,
    COUNTER_COLLECTIONS.NOTIFICATIONS,
    uniqueIds.length
  );
  let totalInserted = 0;

  for (let i = 0; i < uniqueIds.length; i += batchSize) {
    const chunk = uniqueIds.slice(i, i + batchSize);
    const result = await db.notification.createMany({
      data: chunk.map((recipientId, idx) => ({
        id: allocatedIds[i + idx],
        recipientId,
        title: cleanTitle,
        message: cleanMessage,
        eventType,
        relatedRecordId: relatedRecordId ?? null,
        createdById: createdById ?? null,
        announcementKey: announcementKey ?? null,
        archivedAt: null,
      })),
    });
    totalInserted += result.count;
  }

  return { count: totalInserted };
};

/**
 * Retrieves paginated, filtered, non-archived notifications belonging to the authenticated user.
 */
export const getUserNotifications = async ({ userId, filters }) => {
  const page = filters.page ?? NOTIFICATION_PAGINATION.DEFAULT_PAGE;
  const limit = filters.limit ?? NOTIFICATION_PAGINATION.DEFAULT_LIMIT;
  const skip = (page - 1) * limit;

  const where = {
    recipientId: userId,
    archivedAt: null,
  };

  if (filters.isRead !== undefined) {
    where.isRead = filters.isRead;
  }
  if (filters.type) {
    where.eventType = filters.type;
  }
  if (filters.startDate || filters.endDate) {
    where.createdAt = {
      ...(filters.startDate
        ? { gte: new Date(`${filters.startDate}T00:00:00.000Z`) }
        : {}),
      ...(filters.endDate
        ? { lte: new Date(`${filters.endDate}T23:59:59.999Z`) }
        : {}),
    };
  }
  if (filters.search) {
    where.OR = [
      { title: { contains: filters.search, mode: 'insensitive' } },
      { message: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  const [notifications, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      select: NOTIFICATION_SAFE_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.notification.count({ where }),
  ]);

  return {
    notifications,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  };
};

/**
 * Retrieves a single non-archived notification belonging strictly to the authenticated user.
 */
export const getNotificationById = async ({ userId, notificationId }) => {
  const notification = await prisma.notification.findFirst({
    where: {
      id: notificationId,
      recipientId: userId,
      archivedAt: null,
    },
    select: NOTIFICATION_SAFE_SELECT,
  });

  if (!notification) {
    throw ApiError.notFound(API_MESSAGES.NOTIFICATION_NOT_FOUND);
  }

  return notification;
};

/**
 * Returns unread, non-archived notification count calculated directly in MySQL.
 */
export const getUnreadCount = async (userId) => {
  const unreadCount = await prisma.notification.count({
    where: {
      recipientId: userId,
      archivedAt: null,
      isRead: false,
    },
  });

  return { unreadCount };
};

/**
 * Marks one owned, non-archived notification as read.
 */
export const markAsRead = async ({ userId, notificationId }) => {
  const existing = await prisma.notification.findFirst({
    where: {
      id: notificationId,
      recipientId: userId,
    },
    select: {
      id: true,
      archivedAt: true,
    },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.NOTIFICATION_NOT_FOUND);
  }

  if (existing.archivedAt !== null) {
    throw ApiError.badRequest(API_MESSAGES.NOTIFICATION_ALREADY_ARCHIVED);
  }

  return prisma.notification.update({
    where: { id: existing.id },
    data: { isRead: true },
    select: NOTIFICATION_SAFE_SELECT,
  });
};

/**
 * Marks all unread, non-archived notifications for the authenticated user as read in one query.
 */
export const markAllAsRead = async (userId) => {
  const result = await prisma.notification.updateMany({
    where: {
      recipientId: userId,
      archivedAt: null,
      isRead: false,
    },
    data: { isRead: true },
  });

  return { updatedCount: result.count };
};

/**
 * Soft-archives one owned notification without deleting the row or affecting other recipients.
 */
export const archiveNotification = async ({ userId, notificationId }) => {
  const existing = await prisma.notification.findFirst({
    where: {
      id: notificationId,
      recipientId: userId,
    },
    select: {
      id: true,
      archivedAt: true,
    },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.NOTIFICATION_NOT_FOUND);
  }

  return prisma.notification.update({
    where: { id: existing.id },
    data: {
      archivedAt: existing.archivedAt ?? new Date(),
    },
    select: NOTIFICATION_SAFE_SELECT,
  });
};

/**
 * Resolves eligible active recipient user IDs for an Admin announcement.
 * Shared by both preview and actual creation so counts always match.
 */
const resolveAnnouncementRecipients = async (
  { targetAudience, roles = [], localityIds = [] },
  db = prisma
) => {
  const uniqueRoles = Array.from(new Set(roles));
  const uniqueLocalityIds = Array.from(new Set(localityIds));

  if (uniqueLocalityIds.length > 0) {
    const foundLocalities = await db.locality.findMany({
      where: { id: { in: uniqueLocalityIds } },
      select: { id: true },
    });
    if (foundLocalities.length !== uniqueLocalityIds.length) {
      throw ApiError.badRequest('One or more specified localityIds do not exist');
    }
  }

  const userWhere = {
    isActive: true,
  };

  if (targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.ROLES) {
    userWhere.role = { in: uniqueRoles };
  } else if (targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.LOCALITIES) {
    userWhere.OR = [
      { localityId: { in: uniqueLocalityIds } },
      { headedLocalities: { some: { id: { in: uniqueLocalityIds } } } },
    ];
  } else if (targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.ROLES_AND_LOCALITIES) {
    userWhere.role = { in: uniqueRoles };
    userWhere.OR = [
      { localityId: { in: uniqueLocalityIds } },
      { headedLocalities: { some: { id: { in: uniqueLocalityIds } } } },
    ];
  }

  const users = await db.user.findMany({
    where: userWhere,
    select: { id: true },
  });

  return Array.from(new Set(users.map((u) => u.id)));
};

/**
 * Previews recipient count for an announcement without writing to the database.
 */
export const previewAnnouncementRecipients = async ({
  targetAudience,
  roles,
  localityIds,
}) => {
  const recipientIds = await resolveAnnouncementRecipients({
    targetAudience,
    roles,
    localityIds,
  });

  return {
    previewOnly: true,
    targetAudience,
    recipientCount: recipientIds.length,
  };
};

/**
 * Admin-only: creates and broadcasts an announcement inside a single transaction.
 */
export const createAnnouncement = async ({
  adminId,
  title,
  message,
  targetAudience,
  roles,
  localityIds,
}) => {
  return prisma.$transaction(async (tx) => {
    const recentDuplicate = await tx.notification.findFirst({
      where: {
        createdById: adminId,
        announcementKey: { not: null },
        title: title.trim(),
        message: message.trim(),
        createdAt: { gte: new Date(Date.now() - 60_000) },
      },
      select: { announcementKey: true },
    });

    if (recentDuplicate) {
      throw ApiError.conflict(
        'A duplicate announcement with the same title and message was already sent recently'
      );
    }

    const recipientIds = await resolveAnnouncementRecipients(
      { targetAudience, roles, localityIds },
      tx
    );

    if (recipientIds.length === 0) {
      throw ApiError.badRequest(
        'No active users match the selected announcement target audience'
      );
    }

    const announcementKey = `ANN-${crypto.randomUUID()}`;

    const result = await createBulkNotifications(
      {
        recipientIds,
        title,
        message,
        eventType: NOTIFICATION_EVENT_TYPE.SYSTEM,
        createdById: adminId,
        announcementKey,
      },
      tx
    );

    return {
      announcementKey,
      title: title.trim(),
      message: message.trim(),
      eventType: NOTIFICATION_EVENT_TYPE.SYSTEM,
      targetAudience,
      createdById: adminId,
      recipientCount: result.count,
    };
  });
};

/**
 * Admin-only: retrieves paginated announcement delivery summaries (excludes private SYSTEM notifications).
 */
export const getAnnouncementHistory = async ({ page = 1, limit = 20 }) => {
  const skip = (page - 1) * limit;

  const grouped = await prisma.notification.groupBy({
    by: ['announcementKey'],
    where: {
      announcementKey: { not: null },
    },
    _count: { _all: true },
    _min: { createdAt: true },
    orderBy: { _min: { createdAt: 'desc' } },
  });

  const total = grouped.length;
  const pageGroups = grouped.slice(skip, skip + limit);
  const pageKeys = pageGroups.map((g) => g.announcementKey);

  if (pageKeys.length === 0) {
    return {
      announcements: [],
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  const [sampleRows, readCounts] = await Promise.all([
    prisma.notification.findMany({
      where: { announcementKey: { in: pageKeys } },
      distinct: ['announcementKey'],
      select: {
        announcementKey: true,
        title: true,
        message: true,
        createdAt: true,
        createdBy: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
    }),
    prisma.notification.groupBy({
      by: ['announcementKey'],
      where: {
        announcementKey: { in: pageKeys },
        isRead: true,
      },
      _count: { _all: true },
    }),
  ]);

  const sampleByKey = new Map(sampleRows.map((row) => [row.announcementKey, row]));
  const readByKey = new Map(readCounts.map((r) => [r.announcementKey, r._count._all]));

  const announcements = pageGroups.map((group) => {
    const sample = sampleByKey.get(group.announcementKey);
    return {
      announcementKey: group.announcementKey,
      title: sample?.title || '',
      message: sample?.message || '',
      createdBy: sample?.createdBy || null,
      recipientCount: group._count._all,
      readCount: readByKey.get(group.announcementKey) || 0,
      createdAt: sample?.createdAt || group._min.createdAt,
    };
  });

  return {
    announcements,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};
