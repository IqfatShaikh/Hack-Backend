import { z } from 'zod';
import {
  INCIDENT_CATEGORIES,
  INCIDENT_PRIORITIES,
  INCIDENT_SOURCES,
  INCIDENT_STATUS_LIST,
  LOCATION_SOURCES,
} from '../constants/incidents.js';

const latitudeRule = z.coerce
  .number({ invalid_type_error: 'Latitude must be a number' })
  .min(-90, 'Latitude must be between -90 and 90')
  .max(90, 'Latitude must be between -90 and 90');

const longitudeRule = z.coerce
  .number({ invalid_type_error: 'Longitude must be a number' })
  .min(-180, 'Longitude must be between -180 and 180')
  .max(180, 'Longitude must be between -180 and 180');

export const incidentIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid incident id'),
  }),
};

export const createIncidentSchema = {
  body: z
    .object({
      category: z.enum(INCIDENT_CATEGORIES),
      description: z
        .string({ required_error: 'Description is required' })
        .trim()
        .min(10, 'Description must be at least 10 characters')
        .max(3000, 'Description must not exceed 3000 characters'),
      latitude: latitudeRule,
      longitude: longitudeRule,
      address: z
        .string({ required_error: 'Address is required' })
        .trim()
        .min(3, 'Address must be at least 3 characters')
        .max(255, 'Address must not exceed 255 characters'),
      locationSource: z.enum(LOCATION_SOURCES).optional().default('GPS'),
      localityId: z.coerce.number().int().positive().optional(),
      source: z.enum(INCIDENT_SOURCES).optional().default('CITIZEN_APP'),
    })
    .strict(),
};

export const listIncidentsQuerySchema = {
  query: z.object({
    localityId: z.coerce.number().int().positive().optional(),
    status: z.enum(INCIDENT_STATUS_LIST).optional(),
    priority: z.enum(INCIDENT_PRIORITIES).optional(),
    category: z.enum(INCIDENT_CATEGORIES).optional(),
    unresolvedOnly: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    search: z.string().trim().min(1).max(120).optional(),
  }),
};

export const updateIncidentSchema = {
  params: incidentIdParamSchema.params,
  body: z
    .object({
      category: z.enum(INCIDENT_CATEGORIES).optional(),
      description: z.string().trim().min(10).max(3000).optional(),
      latitude: latitudeRule.optional(),
      longitude: longitudeRule.optional(),
      address: z.string().trim().min(3).max(255).optional(),
      locationSource: z.enum(LOCATION_SOURCES).optional(),
      priority: z.enum(INCIDENT_PRIORITIES).optional(),
      internalNotes: z.string().trim().max(3000).optional().nullable(),
      duplicateOfId: z.coerce.number().int().positive().optional().nullable(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one updatable field must be provided',
    }),
};

export const updateIncidentStatusSchema = {
  params: incidentIdParamSchema.params,
  body: z
    .object({
      status: z.enum(INCIDENT_STATUS_LIST),
      note: z.string().trim().max(1000).optional().nullable(),
      duplicateOfId: z.coerce.number().int().positive().optional().nullable(),
    })
    .strict(),
};

export const assignIncidentSchema = {
  params: incidentIdParamSchema.params,
  body: z
    .object({
      groundTeamId: z.coerce
        .number({ required_error: 'groundTeamId is required' })
        .int()
        .positive('groundTeamId must be a positive integer'),
      priority: z.enum(INCIDENT_PRIORITIES).optional(),
      note: z.string().trim().max(1000).optional().nullable(),
    })
    .strict(),
};

export const uploadMediaBodySchema = {
  params: incidentIdParamSchema.params,
  body: z
    .object({
      evidenceStage: z.enum(['REPORT', 'INSPECTION', 'REPAIR']).optional().default('REPORT'),
    })
    .optional(),
};

const dateFilterRule = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Invalid date format');

export const nearbyIncidentsQuerySchema = {
  query: z
    .object({
      latitude: latitudeRule,
      longitude: longitudeRule,
      radiusKm: z.coerce
        .number({ invalid_type_error: 'radiusKm must be a number' })
        .min(0.1, 'radiusKm must be at least 0.1 km')
        .max(50, 'radiusKm must not exceed 50 km')
        .optional()
        .default(5),
      category: z.enum(INCIDENT_CATEGORIES).optional(),
      status: z.enum(INCIDENT_STATUS_LIST).optional(),
      localityId: z.coerce.number().int().positive().optional(),
      startDate: dateFilterRule.optional(),
      endDate: dateFilterRule.optional(),
      limit: z.coerce.number().int().min(1).max(50).optional().default(20),
    })
    .superRefine((data, ctx) => {
      if (data.startDate && data.endDate && Date.parse(data.startDate) > Date.parse(data.endDate)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['startDate'],
          message: 'startDate must not be after endDate',
        });
      }
    }),
};
