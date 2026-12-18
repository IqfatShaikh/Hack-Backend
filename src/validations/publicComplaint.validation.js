import { z } from 'zod';
import {
  PUBLIC_AUTHORITY_CODES,
  PUBLIC_COMPLAINT_STATUS_LIST,
} from '../constants/authorities.js';

export const complaintIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid public complaint id'),
  }),
};

export const createPublicComplaintSchema = {
  body: z
    .object({
      incidentId: z.coerce.number().int().positive().optional().nullable(),
      localityId: z.coerce.number().int().positive().optional().nullable(),
      authorityCode: z.enum(PUBLIC_AUTHORITY_CODES),
      externalReferenceNumber: z
        .string()
        .trim()
        .min(3, 'Reference number must be at least 3 characters')
        .max(120)
        .optional()
        .nullable(),
      remarks: z.string().trim().max(2000).optional().nullable(),
    })
    .strict(),
};

export const listMyComplaintsQuerySchema = {
  query: z.object({
    status: z.enum(PUBLIC_COMPLAINT_STATUS_LIST).optional(),
    authorityCode: z.enum(PUBLIC_AUTHORITY_CODES).optional(),
    incidentId: z.coerce.number().int().positive().optional(),
  }),
};

export const updateComplaintReferenceSchema = {
  params: complaintIdParamSchema.params,
  body: z
    .object({
      externalReferenceNumber: z
        .string({ required_error: 'externalReferenceNumber is required' })
        .trim()
        .min(3, 'externalReferenceNumber must be at least 3 characters')
        .max(120),
      submittedAt: z
        .string()
        .trim()
        .refine((val) => !Number.isNaN(Date.parse(val)), 'Invalid submittedAt date')
        .optional(),
      remarks: z.string().trim().max(2000).optional().nullable(),
    })
    .strict(),
};

export const addComplaintFollowUpSchema = {
  params: complaintIdParamSchema.params,
  body: z
    .object({
      remarks: z
        .string({ required_error: 'Follow-up remarks are required' })
        .trim()
        .min(3, 'Follow-up remarks must be at least 3 characters')
        .max(2000),
    })
    .strict(),
};

export const updateComplaintStatusSchema = {
  params: complaintIdParamSchema.params,
  body: z
    .object({
      submissionStatus: z.enum(PUBLIC_COMPLAINT_STATUS_LIST),
      remarks: z.string().trim().max(2000).optional().nullable(),
    })
    .strict(),
};
