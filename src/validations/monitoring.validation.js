import { z } from 'zod';
import { ANALYTICS_SOURCES } from './analytics.validation.js';

export const monitoringQuerySchema = {
  query: z.object({
    localityId: z.coerce.number().int().positive('localityId must be a positive integer').optional(),
    source: z.enum(ANALYTICS_SOURCES).optional().default('ALL'),
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  }),
};

export const monitoringLocalityParamSchema = {
  params: z.object({
    localityId: z.coerce.number().int().positive('Invalid localityId'),
  }),
  query: z.object({
    source: z.enum(ANALYTICS_SOURCES).optional().default('ALL'),
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  }),
};
