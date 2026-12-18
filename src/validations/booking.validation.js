import { z } from 'zod';
import { BOOKING_STATUS_LIST, TANKER_TYPES } from '../constants/tankers.js';

const dateStringRule = z
  .string({ required_error: 'requestedDate is required' })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'requestedDate must be in YYYY-MM-DD format')
  .refine((val) => {
    const parsed = new Date(`${val}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(val);
  }, 'requestedDate is not a valid calendar date');

const timeStringRule = z
  .string({ required_error: 'requestedTime is required' })
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'requestedTime must be in HH:MM or HH:MM:SS 24-hour format');

const latitudeRule = z.coerce
  .number({ invalid_type_error: 'Latitude must be a number' })
  .min(-90, 'Latitude must be between -90 and 90')
  .max(90, 'Latitude must be between -90 and 90');

const longitudeRule = z.coerce
  .number({ invalid_type_error: 'Longitude must be a number' })
  .min(-180, 'Longitude must be between -180 and 180')
  .max(180, 'Longitude must be between -180 and 180');

export const bookingIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid booking id'),
  }),
};

const addPairedCoordinateValidation = (schema) =>
  schema.superRefine((data, ctx) => {
    const hasLat = data.latitude !== undefined;
    const hasLng = data.longitude !== undefined;
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasLat ? 'longitude' : 'latitude'],
        message: 'Both latitude and longitude must be provided together',
      });
    }
  });

export const createBookingSchema = {
  body: addPairedCoordinateValidation(
    z
      .object({
        localityId: z.coerce.number().int().positive().optional(),
        tankerType: z.enum(TANKER_TYPES).optional().default('POTABLE'),
        quantity: z.coerce
          .number({ required_error: 'quantity is required', invalid_type_error: 'quantity must be a number' })
          .positive('quantity must be greater than 0')
          .max(1000000, 'quantity exceeds maximum permitted request'),
        deliveryAddress: z
          .string({ required_error: 'deliveryAddress is required' })
          .trim()
          .min(5, 'deliveryAddress must be at least 5 characters')
          .max(255, 'deliveryAddress must not exceed 255 characters'),
        latitude: latitudeRule.optional(),
        longitude: longitudeRule.optional(),
        requestedDate: dateStringRule,
        requestedTime: timeStringRule,
        reason: z
          .string({ required_error: 'reason is required' })
          .trim()
          .min(5, 'reason must be at least 5 characters')
          .max(2000, 'reason must not exceed 2000 characters'),
      })
      .strict()
  ),
};

export const listBookingsQuerySchema = {
  query: z.object({
    localityId: z.coerce.number().int().positive().optional(),
    status: z.enum(BOOKING_STATUS_LIST).optional(),
    requestedDate: dateStringRule.optional(),
    search: z.string().trim().min(1).max(120).optional(),
  }),
};

export const updateBookingSchema = {
  params: bookingIdParamSchema.params,
  body: addPairedCoordinateValidation(
    z
      .object({
        deliveryAddress: z.string().trim().min(5).max(255).optional(),
        latitude: latitudeRule.optional(),
        longitude: longitudeRule.optional(),
        requestedDate: dateStringRule.optional(),
        requestedTime: timeStringRule.optional(),
        quantity: z.coerce.number().positive().max(1000000).optional(),
        reason: z.string().trim().min(5).max(2000).optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one booking field must be provided',
      })
  ),
};

export const approveBookingSchema = {
  params: bookingIdParamSchema.params,
  body: z
    .object({
      note: z.string().trim().max(1000).optional().nullable(),
    })
    .optional()
    .default({}),
};

export const rejectBookingSchema = {
  params: bookingIdParamSchema.params,
  body: z
    .object({
      reason: z
        .string({ required_error: 'Rejection reason is required' })
        .trim()
        .min(5, 'Rejection reason must be at least 5 characters')
        .max(1000),
    })
    .strict(),
};

export const assignBookingSchema = {
  params: bookingIdParamSchema.params,
  body: z
    .object({
      tankerId: z.coerce
        .number({ required_error: 'tankerId is required' })
        .int()
        .positive('tankerId must be a positive integer'),
      groundTeamId: z.coerce
        .number()
        .int()
        .positive('groundTeamId must be a positive integer')
        .optional()
        .nullable(),
      note: z.string().trim().max(1000).optional().nullable(),
    })
    .strict(),
};

export const dispatchBookingSchema = {
  params: bookingIdParamSchema.params,
  body: z
    .object({
      note: z.string().trim().max(1000).optional().nullable(),
    })
    .optional()
    .default({}),
};

export const confirmDeliverySchema = {
  params: bookingIdParamSchema.params,
  body: z
    .object({
      deliveredQuantity: z.coerce
        .number({
          required_error: 'deliveredQuantity is required',
          invalid_type_error: 'deliveredQuantity must be a number',
        })
        .positive('deliveredQuantity must be greater than 0')
        .max(1000000),
      remarks: z
        .string({ required_error: 'Delivery remarks are required' })
        .trim()
        .min(5, 'Delivery remarks must be at least 5 characters')
        .max(1000),
    })
    .strict(),
};

export const cancelBookingSchema = {
  params: bookingIdParamSchema.params,
  body: z
    .object({
      reason: z
        .string({ required_error: 'Cancellation reason is required' })
        .trim()
        .min(5, 'Cancellation reason must be at least 5 characters')
        .max(1000),
    })
    .strict(),
};
