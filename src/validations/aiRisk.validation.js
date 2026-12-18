import { z } from 'zod';
import { INCIDENT_CATEGORIES } from '../constants/incidents.js';

export const AI_RISK_LEVELS = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export const AI_REVIEW_STATUSES = Object.freeze(['PENDING', 'ACCEPTED', 'REJECTED']);
export const AI_SUGGESTED_PRIORITIES = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL']);

export const incidentAnalysisParamSchema = {
  params: z.object({
    incidentId: z.coerce.number().int().positive('Invalid incidentId'),
  }),
};

export const sensorAnalysisParamSchema = {
  params: z.object({
    sensorId: z.coerce.number().int().positive('Invalid sensorId'),
  }),
};

export const analysisIdParamSchema = {
  params: z.object({
    analysisId: z.coerce.number().int().positive('Invalid analysisId'),
  }),
};

export const listAnalysesQuerySchema = {
  query: z.object({
    incidentId: z.coerce.number().int().positive().optional(),
    sensorDeviceId: z.coerce.number().int().positive().optional(),
    reviewStatus: z.enum(AI_REVIEW_STATUSES).optional(),
    riskLevel: z.enum(AI_RISK_LEVELS).optional(),
    scope: z.enum(['INCIDENT', 'SENSOR_PATTERN']).optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
};

export const reviewAnalysisSchema = {
  params: analysisIdParamSchema.params,
  body: z
    .object({
      reviewStatus: z.enum(['ACCEPTED', 'REJECTED']),
      reviewNote: z.string().trim().max(1000).optional().nullable(),
      applySuggestedPriority: z.boolean().optional().default(false),
    })
    .strict(),
};

/**
 * Strict schema validating structured Gemini AI output before storing in MySQL.
 */
export const geminiOutputSchema = z.object({
  suggestedCategory: z.enum(INCIDENT_CATEGORIES).nullable().optional(),
  riskScore: z.coerce.number().int().min(0).max(100),
  riskLevel: z.enum(AI_RISK_LEVELS),
  suggestedPriority: z.enum(AI_SUGGESTED_PRIORITIES),
  summary: z.string().trim().min(5).max(2000),
  recommendation: z.string().trim().min(5).max(2000),
});
