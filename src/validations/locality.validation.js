import { z } from 'zod';

export const localityIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid locality id'),
  }),
};

export const listLocalitiesQuerySchema = {
  query: z.object({
    search: z.string().trim().min(1).max(120).optional(),
  }),
};

export const createLocalitySchema = {
  body: z
    .object({
      name: z
        .string({ required_error: 'Locality name is required' })
        .trim()
        .min(2, 'Locality name must be at least 2 characters')
        .max(120, 'Locality name must not exceed 120 characters'),
      description: z
        .string()
        .trim()
        .max(2000, 'Description must not exceed 2000 characters')
        .optional()
        .nullable(),
      localityHeadId: z.number().int().positive().optional().nullable(),
    })
    .strict(),
};

export const updateLocalitySchema = {
  params: localityIdParamSchema.params,
  body: z
    .object({
      name: z
        .string()
        .trim()
        .min(2, 'Locality name must be at least 2 characters')
        .max(120, 'Locality name must not exceed 120 characters')
        .optional(),
      description: z
        .string()
        .trim()
        .max(2000, 'Description must not exceed 2000 characters')
        .optional()
        .nullable(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field (name or description) must be provided',
    }),
};

export const assignLocalityHeadSchema = {
  params: localityIdParamSchema.params,
  body: z
    .object({
      localityHeadId: z
        .number({ invalid_type_error: 'localityHeadId must be a positive integer or null' })
        .int()
        .positive()
        .nullable(),
    })
    .strict(),
};
