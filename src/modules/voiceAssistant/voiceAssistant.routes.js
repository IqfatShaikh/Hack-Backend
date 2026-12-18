import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { createRateLimiter, getClientIp } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validation.middleware.js';
import {
  appendVoiceMessageHandler,
  createVoiceSessionHandler,
  endVoiceConversationHandler,
  executeVoiceToolHandler,
  getVoiceConversationHandler,
  listVoiceConversationsHandler,
} from './voiceAssistant.controller.js';
import {
  appendVoiceMessageSchema,
  conversationIdParamSchema,
  createVoiceSessionSchema,
  executeVoiceToolSchema,
} from './voiceAssistant.validation.js';

const router = Router();

const voiceSessionLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyGenerator: (req) => `voice-session:${req.user?.id || getClientIp(req)}`,
  message: 'Too many voice session requests. Please wait before starting another live session.',
});

const voiceToolLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 150,
  keyGenerator: (req) => `voice-tool:${req.user?.id || getClientIp(req)}`,
  message: 'Too many assistant tool calls. Please slow down slightly.',
});

router.use(authenticate);

router.post('/sessions', voiceSessionLimiter, validate(createVoiceSessionSchema), createVoiceSessionHandler);
router.post('/tools/execute', voiceToolLimiter, validate(executeVoiceToolSchema), executeVoiceToolHandler);
router.get('/conversations', listVoiceConversationsHandler);
router.get('/conversations/:id', validate(conversationIdParamSchema), getVoiceConversationHandler);
router.post(
  '/conversations/:id/messages',
  validate(appendVoiceMessageSchema),
  appendVoiceMessageHandler
);
router.post(
  '/conversations/:id/end',
  validate(conversationIdParamSchema),
  endVoiceConversationHandler
);

export default router;
