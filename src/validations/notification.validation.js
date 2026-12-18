import { z } from 'zod';
import {
  ANNOUNCEMENT_TARGET_AUDIENCE,
  ANNOUNCEMENT_TARGET_AUDIENCES,
  NOTIFICATION_EVENT_TYPES,
  NOTIFICATION_PAGINATION,
} from '../constants/notifications.js';
import { ALL_ROLES } from '../constants/roles.js';

const dateStringRule = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine((val) => {
    const parsed = new Date(`${val}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(val);
  }, 'Invalid calendar date');

export const notificationIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid notification id'),
  }),
};

export const listNotificationsQuerySchema = {
  query: z
    .object({
      page: z.coerce
        .number()
        .int()
        .min(1)
        .optional()
        .default(NOTIFICATION_PAGINATION.DEFAULT_PAGE),
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(
          NOTIFICATION_PAGINATION.MAX_LIMIT,
          `limit must not exceed ${NOTIFICATION_PAGINATION.MAX_LIMIT}`
        )
        .optional()
        .default(NOTIFICATION_PAGINATION.DEFAULT_LIMIT),
      isRead: z
        .enum(['true', 'false'])
        .transform((val) => val === 'true')
        .optional(),
      type: z.enum(NOTIFICATION_EVENT_TYPES).optional(),
      startDate: dateStringRule.optional(),
      endDate: dateStringRule.optional(),
      search: z.string().trim().min(1).max(120).optional(),
    })
    .superRefine((data, ctx) => {
      if (data.startDate && data.endDate && data.startDate > data.endDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['startDate'],
          message: 'startDate must not be after endDate',
        });
      }
    }),
};

export const createAnnouncementSchema = {
  body: z
    .object({
      title: z
        .string({ required_error: 'title is required' })
        .trim()
        .min(3, 'title must be at least 3 characters')
        .max(180, 'title must not exceed 180 characters'),
      message: z
        .string({ required_error: 'message is required' })
        .trim()
        .min(5, 'message must be at least 5 characters')
        .max(5000, 'message must not exceed 5000 characters'),
      targetAudience: z.enum(ANNOUNCEMENT_TARGET_AUDIENCES),
      roles: z.array(z.enum(ALL_ROLES)).optional(),
      localityIds: z.array(z.coerce.number().int().positive()).optional(),
      previewOnly: z.boolean().optional().default(false),
    })
    .strict()
    .superRefine((data, ctx) => {
      if (
        (data.targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.ROLES ||
          data.targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.ROLES_AND_LOCALITIES) &&
        (!data.roles || data.roles.length === 0)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['roles'],
          message: `roles must be a non-empty array for targetAudience ${data.targetAudience}`,
        });
      }

      if (
        (data.targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.LOCALITIES ||
          data.targetAudience === ANNOUNCEMENT_TARGET_AUDIENCE.ROLES_AND_LOCALITIES) &&
        (!data.localityIds || data.localityIds.length === 0)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['localityIds'],
          message: `localityIds must be a non-empty array for targetAudience ${data.targetAudience}`,
        });
      }
    }),
};

export const listAnnouncementsQuerySchema = {
  query: z.object({
    page: z.coerce
      .number()
      .int()
      .min(1)
      .optional()
      .default(NOTIFICATION_PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(NOTIFICATION_PAGINATION.MAX_LIMIT)
      .optional()
      .default(NOTIFICATION_PAGINATION.DEFAULT_LIMIT),
  }),
};
