import { z } from 'zod';
import { TANKER_AVAILABILITY_LIST, TANKER_TYPES } from '../constants/tankers.js';

export const tankerIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid tanker id'),
  }),
};

export const createTankerSchema = {
  body: z
    .object({
      tankerName: z
        .string({ required_error: 'tankerName is required' })
        .trim()
        .min(2, 'tankerName must be at least 2 characters')
        .max(120, 'tankerName must not exceed 120 characters'),
      capacity: z.coerce
        .number({ invalid_type_error: 'capacity must be a number' })
        .positive('capacity must be greater than 0')
        .max(1000000, 'capacity is unrealistically large'),
      tankerType: z.enum(TANKER_TYPES).optional().default('POTABLE'),
      localityId: z.coerce
        .number({ required_error: 'localityId is required' })
        .int()
        .positive('localityId must be a positive integer'),
      availabilityStatus: z.enum(TANKER_AVAILABILITY_LIST).optional().default('AVAILABLE'),
    })
    .strict(),
};

export const listTankersQuerySchema = {
  query: z.object({
    localityId: z.coerce.number().int().positive().optional(),
    tankerType: z.enum(TANKER_TYPES).optional(),
    availabilityStatus: z.enum(TANKER_AVAILABILITY_LIST).optional(),
    allocatedOnly: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    search: z.string().trim().min(1).max(120).optional(),
  }),
};

export const checkTankerAvailabilityQuerySchema = {
  query: z.object({
    localityId: z.coerce.number().int().positive().optional(),
    tankerType: z.enum(TANKER_TYPES).optional(),
    minCapacity: z.coerce.number().positive().optional(),
  }),
};

export const updateTankerSchema = {
  params: tankerIdParamSchema.params,
  body: z
    .object({
      tankerName: z.string().trim().min(2).max(120).optional(),
      capacity: z.coerce.number().positive('capacity must be greater than 0').max(1000000).optional(),
      tankerType: z.enum(TANKER_TYPES).optional(),
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one tanker field must be provided',
    }),
};

export const updateTankerStatusSchema = {
  params: tankerIdParamSchema.params,
  body: z
    .object({
      availabilityStatus: z.enum(TANKER_AVAILABILITY_LIST),
      note: z.string().trim().max(1000).optional().nullable(),
    })
    .strict(),
};
