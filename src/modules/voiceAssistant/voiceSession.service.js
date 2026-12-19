import crypto from 'node:crypto';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../../utils/idGenerator.js';
import { logger } from '../../utils/logger.js';
import {
  buildVoiceAssistantPrompt,
  getGeminiToolDeclarationsForRole,
  getToolDefinitionsForRole,
  VOICE_TOOLS_BY_ROLE,
} from './voiceAssistant.prompt.js';

/**
 * Mints a short-lived single-use Gemini Live API ephemeral token via v1alpha/auth_tokens.
 * Keeps permanent GEMINI_API_KEY strictly on the backend (never exposed to browser clients).
 */
export const mintGeminiLiveEphemeralToken = async ({
  user,
  language = 'en',
  fetchFn = fetch,
  apiKey = process.env.GEMINI_API_KEY || env.ai.geminiApiKey,
}) => {
  if (!apiKey) {
    return { available: false, reason: 'GEMINI_NOT_CONFIGURED' };
  }

  const instructions = buildVoiceAssistantPrompt({ user, language });
  const tools = getGeminiToolDeclarationsForRole(user.role);
  const now = Date.now();
  const expireTime = new Date(now + 10 * 60 * 1000).toISOString();
  const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ai.geminiTimeoutMs || 12000);

  try {
    const response = await fetchFn(
      `https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          uses: 1,
          expireTime,
          newSessionExpireTime,
        }),
      }
    );

    if (!response.ok) {
      return { available: false, reason: `GEMINI_HTTP_${response.status}` };
    }

    const payload = await response.json();
    const ephemeralToken = payload?.name;
    if (!ephemeralToken || !String(ephemeralToken).startsWith('auth_tokens/')) {
      return { available: false, reason: 'GEMINI_INVALID_TOKEN_RESPONSE' };
    }

    return {
      available: true,
      provider: 'GEMINI_LIVE',
      mode: 'GEMINI_LIVE_WS',
      ephemeralToken,
      expiresAt: payload?.expireTime || expireTime,
      wsUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
      model: `models/${env.ai.geminiLiveModel || 'gemini-3.8-live'}`,
      voice: env.ai.geminiLiveVoice || 'Puck',
      systemInstruction: instructions,
      tools,
    };
  } catch (error) {
    logger.warn('Gemini Live ephemeral token minting failed; using safe fallback', {
      message: error.message,
    });
    return { available: false, reason: 'GEMINI_REQUEST_FAILED' };
  } finally {
    clearTimeout(timeout);
  }
};

/**
 * Mints a short-lived OpenAI Realtime client secret via REST API without exposing permanent OPENAI_API_KEY.
 * Preserved for backwards compatibility if OpenAI Realtime is explicitly configured as secondary provider.
 */
export const mintOpenAiRealtimeClientSecret = async ({
  user,
  language,
  fetchFn = fetch,
  apiKey = process.env.OPENAI_API_KEY || env.ai.openaiApiKey,
}) => {
  if (!apiKey) {
    return { available: false, reason: 'OPENAI_NOT_CONFIGURED' };
  }

  const instructions = buildVoiceAssistantPrompt({ user, language });
  const tools = getToolDefinitionsForRole(user.role);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetchFn('https://api.openai.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        session: {
          type: 'realtime',
          model: env.ai.openaiRealtimeModel,
          instructions,
          tools,
          audio: {
            output: {
              voice: env.ai.openaiRealtimeVoice,
            },
          },
        },
      }),
    });

    if (!response.ok) {
      return { available: false, reason: `OPENAI_HTTP_${response.status}` };
    }

    const payload = await response.json();
    const clientSecret = payload?.value || payload?.client_secret?.value;
    if (!clientSecret) {
      return { available: false, reason: 'OPENAI_INVALID_RESPONSE' };
    }

    return {
      available: true,
      provider: 'OPENAI_REALTIME',
      mode: 'REALTIME_WEBRTC',
      clientSecret,
      expiresAt: payload?.expires_at || null,
      webrtcUrl: 'https://api.openai.com/v1/realtime/calls',
      model: env.ai.openaiRealtimeModel,
      voice: env.ai.openaiRealtimeVoice,
    };
  } catch (error) {
    logger.warn('OpenAI Realtime session creation failed; using safe fallback', {
      message: error.message,
    });
    return { available: false, reason: 'OPENAI_REQUEST_FAILED' };
  } finally {
    clearTimeout(timeout);
  }
};

/**
 * Creates an authenticated AQUANEX voice conversation and issues a short-lived
 * Gemini Live ephemeral token (or fallback mode if live API is unavailable).
 */
export const createVoiceSession = async ({
  requester,
  language = 'en',
  requireRealtime = false,
  fetchFn = fetch,
}) => {
  const gemini = await mintGeminiLiveEphemeralToken({
    user: requester,
    language,
    fetchFn,
  });

  const realtime = gemini.available
    ? { available: false, reason: 'SUPERSEDED_BY_GEMINI_LIVE' }
    : await mintOpenAiRealtimeClientSecret({
        user: requester,
        language,
        fetchFn,
      });

  if (requireRealtime && !gemini.available && !realtime.available) {
    throw ApiError.serviceUnavailable(
      `Live AI voice service is unavailable (${gemini.reason || realtime.reason}). Use text fallback mode.`
    );
  }

  const mode = gemini.available
    ? 'GEMINI_LIVE_WS'
    : realtime.available
      ? 'REALTIME_WEBRTC'
      : 'TEXT_FALLBACK';

  const expiresAt = new Date(Date.now() + env.ai.voiceSessionTtlSeconds * 1000);
  const sessionTokenId = `aqx_vs_${crypto.randomUUID()}`;

  const greetingTranscript =
    language === 'hi'
      ? `नमस्ते ${requester.name}, मैं AQUANEX AI हूँ। आज मैं जल रिसाव, गुणवत्ता या टैंकर सेवा में आपकी क्या सहायता कर सकता हूँ?`
      : language === 'hinglish'
        ? `Namaste ${requester.name}! Main AQUANEX AI hoon. Aap water leakage, quality, ya tanker booking ke baare mein pooch sakte hain.`
        : `Hello ${requester.name}, I am AQUANEX AI. How can I help you manage water issues today?`;

  const conversationId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.VOICE_CONVERSATIONS);
  const greetingMsgId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.VOICE_MESSAGES);

  const conversation = await prisma.voiceConversation.create({
    data: {
      id: conversationId,
      sessionTokenId,
      userId: requester.id,
      userRole: requester.role,
      localityId: requester.localityId ?? null,
      language,
      status: 'ACTIVE',
      expiresAt,
      messages: {
        create: {
          id: greetingMsgId,
          sender: 'ASSISTANT',
          inputMode: mode === 'TEXT_FALLBACK' ? 'TEXT' : 'VOICE',
          transcript: greetingTranscript,
        },
      },
    },
    include: {
      messages: { orderBy: { createdAt: 'asc' } },
    },
  });

  return {
    conversation,
    sessionConfig: {
      language,
      role: requester.role,
      allowedTools: VOICE_TOOLS_BY_ROLE[requester.role] || [],
      tools: getToolDefinitionsForRole(requester.role),
      mode,
      gemini,
      realtime,
    },
  };
};
