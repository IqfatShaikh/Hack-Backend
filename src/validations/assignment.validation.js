import { z } from 'zod';
import { ASSIGNMENT_STATUS_LIST } from '../constants/incidents.js';

export const assignmentIdSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid assignment id'),
  }),
};

export const listAssignmentsQuerySchema = {
  query: z.object({
    taskStatus: z.enum(ASSIGNMENT_STATUS_LIST).optional(),
    incidentId: z.coerce.number().int().positive().optional(),
    groundTeamId: z.coerce.number().int().positive().optional(),
    localityId: z.coerce.number().int().positive().optional(),
  }),
};

export const updateAssignmentStatusSchema = {
  params: assignmentIdSchema.params,
  body: z
    .object({
      taskStatus: z.enum(ASSIGNMENT_STATUS_LIST),
      note: z.string().trim().max(1000).optional().nullable(),
    })
    .strict(),
};

export const submitInspectionSchema = {
  params: assignmentIdSchema.params,
  body: z
    .object({
      inspectionNotes: z
        .string({ required_error: 'inspectionNotes is required' })
        .trim()
        .min(5, 'inspectionNotes must be at least 5 characters')
        .max(3000, 'inspectionNotes must not exceed 3000 characters'),
      repairSummary: z
        .string()
        .trim()
        .min(5, 'repairSummary must be at least 5 characters')
        .max(3000)
        .optional()
        .nullable(),
      markCompleted: z.boolean().optional().default(false),
    })
    .strict(),
};
