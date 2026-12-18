import { z } from 'zod';
import { INCIDENT_CATEGORIES, INCIDENT_STATUS_LIST } from '../constants/incidents.js';
import { SENSOR_PARAMETERS } from '../constants/iot.js';
import { BOOKING_STATUS_LIST } from '../constants/tankers.js';

export const ANALYTICS_PERIODS = Object.freeze(['DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM']);
export const ANALYTICS_SOURCES = Object.freeze(['ACTUAL', 'SIMULATED', 'ALL']);

const dateFilterRule = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Invalid date format (expected YYYY-MM-DD or ISO-8601)');

const baseFilterShape = {
  startDate: dateFilterRule.optional(),
  endDate: dateFilterRule.optional(),
  period: z.enum(ANALYTICS_PERIODS).optional().default('MONTHLY'),
  localityId: z.coerce.number().int().positive('localityId must be a positive integer').optional(),
  parameter: z.enum(SENSOR_PARAMETERS).optional(),
  source: z.enum(ANALYTICS_SOURCES).optional().default('ALL'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
};

const addDateRangeValidation = (schema) =>
  schema.superRefine((data, ctx) => {
    if (data.startDate && data.endDate && Date.parse(data.startDate) > Date.parse(data.endDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['startDate'],
        message: 'startDate must not be after endDate',
      });
    }
    if ((data.startDate && !data.endDate) || (!data.startDate && data.endDate)) {
      // Single-bound ranges are valid (open-ended on the other side)
    }
  });

export const analyticsQuerySchema = {
  query: addDateRangeValidation(z.object(baseFilterShape)),
};

export const incidentAnalyticsQuerySchema = {
  query: addDateRangeValidation(
    z.object({
      ...baseFilterShape,
      status: z.enum(INCIDENT_STATUS_LIST).optional(),
      incidentType: z.enum(INCIDENT_CATEGORIES).optional(),
    })
  ),
};

export const tankerAnalyticsQuerySchema = {
  query: addDateRangeValidation(
    z.object({
      ...baseFilterShape,
      status: z.enum(BOOKING_STATUS_LIST).optional(),
    })
  ),
};
