import { z } from 'zod';
import { ALL_ROLES, ROLES } from '../constants/roles.js';

const roleEnum = z.enum(ALL_ROLES);

const phoneRule = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{7,15}$/, 'Phone number must be 7 to 15 digits (optional leading +)')
  .optional()
  .nullable();

const nameRule = z
  .string()
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(120, 'Name must not exceed 120 characters');

export const adminCreateUserSchema = z
  .object({
    name: nameRule,
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Invalid email address')
      .max(191),
    password: z
      .string({ required_error: 'Password is required' })
      .min(8, 'Password must be at least 8 characters long')
      .max(100)
      .regex(
        /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/,
        'Password must contain at least one uppercase letter, one lowercase letter, and one digit'
      ),
    phone: phoneRule,
    role: roleEnum,
    localityId: z.number().int().positive().optional().nullable(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.role === ROLES.LOCALITY_HEAD || data.role === ROLES.GROUND_TEAM) &&
      !data.localityId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['localityId'],
        message: `localityId is required when creating a ${data.role} account`,
      });
    }
  });

export const userIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid user id'),
  }),
};

export const updateUserSchema = {
  params: userIdParamSchema.params,
  body: z
    .object({
      name: nameRule.optional(),
      phone: phoneRule,
      localityId: z.number().int().positive().optional().nullable(),
      role: roleEnum.optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one updatable field must be provided',
    }),
};

export const updateMyProfileSchema = {
  body: z
    .object({
      name: nameRule.optional(),
      phone: phoneRule,
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one profile field (name or phone) must be provided',
    }),
};

export const updateUserStatusSchema = {
  params: userIdParamSchema.params,
  body: z
    .object({
      isActive: z.boolean({ required_error: 'isActive boolean is required' }),
    })
    .strict(),
};

export const updateUserRoleSchema = {
  params: userIdParamSchema.params,
  body: z
    .object({
      role: roleEnum,
      localityId: z.number().int().positive().optional().nullable(),
    })
    .strict()
    .superRefine((data, ctx) => {
      if (
        (data.role === ROLES.LOCALITY_HEAD || data.role === ROLES.GROUND_TEAM) &&
        !data.localityId
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['localityId'],
          message: `localityId is required when assigning ${data.role} role`,
        });
      }
    }),
};

export const listUsersQuerySchema = {
  query: z.object({
    role: roleEnum.optional(),
    localityId: z.coerce.number().int().positive().optional(),
    isActive: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    search: z.string().trim().min(1).max(120).optional(),
  }),
};

export const localityIdParamSchema = {
  params: z.object({
    localityId: z.coerce.number().int().positive('Invalid localityId'),
  }),
};

export const assignmentIdParamSchema = {
  params: z.object({
    assignmentId: z.coerce.number().int().positive('Invalid assignmentId'),
  }),
};
