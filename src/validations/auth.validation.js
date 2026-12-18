import { z } from 'zod';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';

const passwordRule = z
  .string({ required_error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters long')
  .max(100, 'Password must not exceed 100 characters')
  .regex(
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/,
    'Password must contain at least one uppercase letter, one lowercase letter, and one digit'
  );

const phoneRule = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{7,15}$/, 'Phone number must be 7 to 15 digits (optional leading +)')
  .optional()
  .nullable();

export const registerSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(120, 'Name must not exceed 120 characters'),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Invalid email address')
      .max(191, 'Email must not exceed 191 characters'),
    password: passwordRule,
    phone: phoneRule,
    localityId: z.number().int().positive('localityId must be a positive integer').optional().nullable(),
    role: z.string().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.role !== undefined && data.role !== ROLES.CITIZEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['role'],
        message: API_MESSAGES.FORBIDDEN_PUBLIC_ROLE,
      });
    }
  });

export const loginSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Invalid email address'),
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required'),
  })
  .strict();

export const refreshTokenSchema = z
  .object({
    refreshToken: z
      .string({ required_error: 'refreshToken is required' })
      .trim()
      .min(1, 'refreshToken is required'),
  })
  .strict();

export const logoutSchema = z
  .object({
    refreshToken: z.string().trim().min(1).optional(),
    allDevices: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.allDevices && !data.refreshToken) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['refreshToken'],
        message: 'refreshToken is required unless allDevices is true',
      });
    }
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ required_error: 'Current password is required' })
      .min(1, 'Current password is required'),
    newPassword: passwordRule,
  })
  .strict();
