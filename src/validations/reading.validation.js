import { z } from 'zod';
import { env } from '../config/env.js';
import {
  ALERT_SEVERITIES,
  ALERT_STATUSES,
  PARAMETER_ALLOWED_UNITS,
  READING_SOURCES,
  SENSOR_PARAMETERS,
} from '../constants/iot.js';

const recordedAtRule = z
  .string({ required_error: 'recordedAt is required' })
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'recordedAt must be a valid ISO-8601 timestamp')
  .refine((val) => {
    const ts = Date.parse(val);
    return ts <= Date.now() + env.iot.maxFutureSkewSeconds * 1000;
  }, 'recordedAt cannot be significantly in the future');

const dateFilterRule = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Invalid date format');

const validateReadingUnit = (parameter, unit, ctx) => {
  const allowedUnits = PARAMETER_ALLOWED_UNITS[parameter] || [];
  if (!allowedUnits.includes(unit.toUpperCase())) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['unit'],
      message: `Unsupported unit '${unit}' for parameter ${parameter}. Allowed: ${allowedUnits.join(', ')}`,
    });
  }
};

export const ingestDeviceReadingSchema = {
  body: z
    .object({
      sensorId: z.coerce.number().int().positive().optional(),
      assetId: z.string().trim().min(1).max(80).optional(),
      parameter: z.enum(SENSOR_PARAMETERS),
      value: z.coerce
        .number({ required_error: 'value is required', invalid_type_error: 'value must be numeric' })
        .finite('value must be a finite number'),
      unit: z
        .string({ required_error: 'unit is required' })
        .trim()
        .min(1)
        .max(30),
      recordedAt: recordedAtRule,
      source: z
        .enum(['ACTUAL', 'MQTT', 'HTTP_WEBHOOK'])
        .optional()
        .default('ACTUAL'),
      idempotencyKey: z.string().trim().min(1).max(100).optional(),
    })
    .strict()
    .superRefine((data, ctx) => {
      validateReadingUnit(data.parameter, data.unit, ctx);
    }),
};

export const simulateReadingSchema = {
  body: z
    .object({
      sensorId: z.coerce
        .number({ required_error: 'sensorId is required' })
        .int()
        .positive('sensorId must be a positive integer'),
      parameter: z.enum(SENSOR_PARAMETERS),
      value: z.coerce
        .number({ required_error: 'value is required', invalid_type_error: 'value must be numeric' })
        .finite('value must be a finite number'),
      unit: z
        .string({ required_error: 'unit is required' })
        .trim()
        .min(1)
        .max(30),
      recordedAt: recordedAtRule,
      source: z
        .enum(['SIMULATED', 'SIMULATOR'])
        .optional()
        .default('SIMULATED'),
      idempotencyKey: z.string().trim().min(1).max(100).optional(),
    })
    .strict()
    .superRefine((data, ctx) => {
      validateReadingUnit(data.parameter, data.unit, ctx);
    }),
};

export const listReadingsQuerySchema = {
  query: z
    .object({
      sensorId: z.coerce.number().int().positive().optional(),
      localityId: z.coerce.number().int().positive().optional(),
      parameter: z.enum(SENSOR_PARAMETERS).optional(),
      source: z.enum(READING_SOURCES).optional(),
      startDate: dateFilterRule.optional(),
      endDate: dateFilterRule.optional(),
      page: z.coerce.number().int().min(1).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(20),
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

export const sensorReadingsQuerySchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid sensor id'),
  }),
  query: z.object({
    parameter: z.enum(SENSOR_PARAMETERS).optional(),
    source: z.enum(READING_SOURCES).optional(),
    startDate: dateFilterRule.optional(),
    endDate: dateFilterRule.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
};

export const alertIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid sensor alert id'),
  }),
};

export const listAlertsQuerySchema = {
  query: z.object({
    sensorId: z.coerce.number().int().positive().optional(),
    localityId: z.coerce.number().int().positive().optional(),
    parameter: z.enum(SENSOR_PARAMETERS).optional(),
    severity: z.enum(ALERT_SEVERITIES).optional(),
    status: z.enum(ALERT_STATUSES).optional(),
    anomalyType: z.string().trim().min(1).max(60).optional(),
    humanReviewStatus: z
      .enum(['PENDING_REVIEW', 'CONFIRMED_ANOMALY', 'FALSE_POSITIVE', 'LINKED_TO_INCIDENT'])
      .optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
};

export const reviewSensorAlertSchema = {
  params: alertIdParamSchema.params,
  body: z
    .object({
      humanReviewStatus: z.enum([
        'PENDING_REVIEW',
        'CONFIRMED_ANOMALY',
        'FALSE_POSITIVE',
        'LINKED_TO_INCIDENT',
      ]),
      reviewNote: z.string().trim().max(1500).optional().nullable(),
      suggestedIncidentId: z.coerce.number().int().positive().optional().nullable(),
    })
    .strict(),
};
