import { z } from 'zod';
import {
  PARAMETER_ALLOWED_UNITS,
  SENSOR_DEVICE_STATUSES,
  SENSOR_PARAMETERS,
  SENSOR_TYPES,
} from '../constants/iot.js';

const latitudeRule = z.coerce
  .number({ invalid_type_error: 'Latitude must be a number' })
  .min(-90, 'Latitude must be between -90 and 90')
  .max(90, 'Latitude must be between -90 and 90');

const longitudeRule = z.coerce
  .number({ invalid_type_error: 'Longitude must be a number' })
  .min(-180, 'Longitude must be between -180 and 180')
  .max(180, 'Longitude must be between -180 and 180');

export const sensorIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid sensor id'),
  }),
};

export const createSensorSchema = {
  body: z
    .object({
      deviceName: z
        .string({ required_error: 'deviceName is required' })
        .trim()
        .min(2, 'deviceName must be at least 2 characters')
        .max(120, 'deviceName must not exceed 120 characters'),
      assetId: z
        .string({ required_error: 'assetId is required' })
        .trim()
        .min(3, 'assetId must be at least 3 characters')
        .max(80, 'assetId must not exceed 80 characters'),
      localityId: z.coerce
        .number({ required_error: 'localityId is required' })
        .int()
        .positive('localityId must be a positive integer'),
      sensorType: z.enum(SENSOR_TYPES),
      latitude: latitudeRule,
      longitude: longitudeRule,
      defaultUnit: z.string().trim().min(1).max(30).optional().nullable(),
      tankHeightCm: z.coerce.number().positive().max(100000).optional().nullable(),
      tankCapacityLiters: z.coerce.number().positive().max(100000000).optional().nullable(),
      deviceStatus: z.enum(SENSOR_DEVICE_STATUSES).optional().default('ACTIVE'),
    })
    .strict(),
};

export const updateSensorSchema = {
  params: sensorIdParamSchema.params,
  body: z
    .object({
      deviceName: z.string().trim().min(2).max(120).optional(),
      localityId: z.coerce.number().int().positive().optional(),
      sensorType: z.enum(SENSOR_TYPES).optional(),
      latitude: latitudeRule.optional(),
      longitude: longitudeRule.optional(),
      defaultUnit: z.string().trim().min(1).max(30).optional().nullable(),
      tankHeightCm: z.coerce.number().positive().max(100000).optional().nullable(),
      tankCapacityLiters: z.coerce.number().positive().max(100000000).optional().nullable(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one updatable sensor field must be provided',
    }),
};

export const updateSensorStatusSchema = {
  params: sensorIdParamSchema.params,
  body: z
    .object({
      deviceStatus: z.enum(SENSOR_DEVICE_STATUSES),
    })
    .strict(),
};

export const listSensorsQuerySchema = {
  query: z.object({
    localityId: z.coerce.number().int().positive().optional(),
    sensorType: z.enum(SENSOR_TYPES).optional(),
    deviceStatus: z.enum(SENSOR_DEVICE_STATUSES).optional(),
    search: z.string().trim().min(1).max(120).optional(),
  }),
};

export const upsertThresholdSchema = {
  params: sensorIdParamSchema.params,
  body: z
    .object({
      parameter: z.enum(SENSOR_PARAMETERS),
      unit: z
        .string({ required_error: 'unit is required' })
        .trim()
        .min(1, 'unit is required')
        .max(30),
      minWarning: z.coerce.number().finite().optional().nullable(),
      maxWarning: z.coerce.number().finite().optional().nullable(),
      minCritical: z.coerce.number().finite().optional().nullable(),
      maxCritical: z.coerce.number().finite().optional().nullable(),
      maxDelta: z.coerce.number().positive('maxDelta must be greater than 0').optional().nullable(),
      continuousMinutes: z.coerce
        .number()
        .int()
        .positive('continuousMinutes must be a positive integer')
        .max(10080)
        .optional()
        .nullable(),
      isActive: z.boolean().optional().default(true),
    })
    .strict()
    .superRefine((data, ctx) => {
      const allowedUnits = PARAMETER_ALLOWED_UNITS[data.parameter] || [];
      if (!allowedUnits.includes(data.unit.toUpperCase())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['unit'],
          message: `Unsupported unit '${data.unit}' for parameter ${data.parameter}. Allowed: ${allowedUnits.join(', ')}`,
        });
      }

      const hasAnyThreshold =
        data.minWarning != null ||
        data.maxWarning != null ||
        data.minCritical != null ||
        data.maxCritical != null ||
        data.maxDelta != null;

      if (!hasAnyThreshold) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['minWarning'],
          message: 'At least one threshold limit (min/max warning/critical or maxDelta) is required',
        });
      }

      if (
        data.minWarning != null &&
        data.maxWarning != null &&
        data.minWarning > data.maxWarning
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['minWarning'],
          message: 'minWarning must be less than or equal to maxWarning',
        });
      }

      if (
        data.minCritical != null &&
        data.maxCritical != null &&
        data.minCritical > data.maxCritical
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['minCritical'],
          message: 'minCritical must be less than or equal to maxCritical',
        });
      }

      if (
        data.minCritical != null &&
        data.minWarning != null &&
        data.minCritical > data.minWarning
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['minCritical'],
          message: 'minCritical must be less than or equal to minWarning',
        });
      }

      if (
        data.maxWarning != null &&
        data.maxCritical != null &&
        data.maxWarning > data.maxCritical
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxWarning'],
          message: 'maxWarning must be less than or equal to maxCritical',
        });
      }
    }),
};
