import { z } from 'zod';

export const VOICE_LANGUAGES = Object.freeze(['en', 'hi', 'hinglish']);
export const VOICE_INPUT_MODES = Object.freeze(['VOICE', 'TEXT']);

export const createVoiceSessionSchema = {
  body: z
    .object({
      language: z.enum(VOICE_LANGUAGES).optional().default('en'),
      requireRealtime: z.boolean().optional().default(false),
    })
    .optional()
    .default({}),
};

export const conversationIdParamSchema = {
  params: z.object({
    id: z.coerce.number().int().positive('Invalid conversation id'),
  }),
};

export const appendVoiceMessageSchema = {
  params: conversationIdParamSchema.params,
  body: z
    .object({
      sender: z.enum(['USER', 'ASSISTANT', 'TOOL']).optional().default('USER'),
      inputMode: z.enum(VOICE_INPUT_MODES).optional().default('TEXT'),
      transcript: z
        .string({ required_error: 'transcript is required' })
        .trim()
        .min(1, 'transcript cannot be empty')
        .max(4000, 'transcript must not exceed 4000 characters'),
      toolName: z.string().trim().max(80).optional().nullable(),
      toolStatus: z.string().trim().max(40).optional().nullable(),
    })
    .strict(),
};

export const executeVoiceToolSchema = {
  body: z
    .object({
      conversationId: z.coerce.number().int().positive().optional(),
      toolName: z
        .string({ required_error: 'toolName is required' })
        .trim()
        .min(2)
        .max(80),
      args: z.record(z.unknown()).optional().default({}),
      confirmed: z.boolean().optional().default(false),
    })
    .strict(),
};
