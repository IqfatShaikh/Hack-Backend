import { prisma } from '../../config/database.js';
import { ApiError } from '../../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../../utils/idGenerator.js';
import { executeAuthorizedVoiceTool } from './voiceTools.service.js';

/**
 * Lists voice conversations owned exclusively by the authenticated user.
 */
export const listUserConversations = async ({ userId, page = 1, limit = 20 }) => {
  const skip = (page - 1) * limit;
  const [conversations, total] = await Promise.all([
    prisma.voiceConversation.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
      include: {
        _count: { select: { messages: true } },
      },
    }),
    prisma.voiceConversation.count({ where: { userId } }),
  ]);

  return {
    conversations,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  };
};

/**
 * Retrieves one owned voice conversation and its ordered message transcripts (never stores raw audio).
 */
export const getConversationDetails = async ({ requester, conversationId }) => {
  const conversation = await prisma.voiceConversation.findUnique({
    where: { id: conversationId },
    include: {
      messages: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  });

  if (!conversation) {
    throw ApiError.notFound('Voice conversation not found');
  }

  if (conversation.userId !== requester.id) {
    throw ApiError.forbidden('You do not have access to this voice conversation');
  }

  return conversation;
};

/**
 * Generates a helpful, role-safe text fallback response backed by real AQUANEX services
 * when the browser uses text fallback or OpenAI Realtime is unavailable.
 */
const buildFallbackTextReply = async ({ requester, transcript }) => {
  const q = transcript.toLowerCase();

  if (q.includes('notification') || q.includes('alert') || q.includes('संदेश') || q.includes('अलर्ट')) {
    const { result } = await executeAuthorizedVoiceTool({
      requester,
      toolName: 'get_notifications',
      args: { limit: 5 },
    });
    return {
      reply:
        requester.role === 'CITIZEN'
          ? `You currently have ${result.unreadCount ?? result.notifications?.length ?? 0} recent notifications fetched from AQUANEX.`
          : `Retrieved ${result.notifications?.length ?? 0} recent notifications for your account.`,
      data: result,
    };
  }

  if (q.includes('dashboard') || q.includes('stat') || q.includes('overview') || q.includes('आंकड़े')) {
    const { result } = await executeAuthorizedVoiceTool({
      requester,
      toolName: 'get_dashboard_statistics',
      args: {},
    });
    return {
      reply: `Retrieved live ${requester.role} dashboard statistics from AQUANEX.`,
      data: result,
    };
  }

  if (q.includes('tanker') || q.includes('टैंकर') || q.includes('available') || q.includes('उपलब्ध')) {
    if (['CITIZEN', 'LOCALITY_HEAD', 'ADMIN'].includes(requester.role)) {
      const { result } = await executeAuthorizedVoiceTool({
        requester,
        toolName: 'getAvailableTankers',
        args: {},
      });
      const tankers = Array.isArray(result?.tankers) ? result.tankers : [];
      return {
        reply: `Found ${tankers.length} available water tanker unit(s) for your permitted locality scope.`,
        data: result,
      };
    }
  }

  if (q.includes('quality') || q.includes('level') || q.includes('ph') || q.includes('tds') || q.includes('पानी')) {
    const { result } = await executeAuthorizedVoiceTool({
      requester,
      toolName: 'getWaterQualityReadings',
      args: {},
    });
    return {
      reply: `Retrieved live water quality and level indicators permitted for ${requester.role}.`,
      data: result,
    };
  }

  if (q.includes('booking') || q.includes('बुक')) {
    const { result } = await executeAuthorizedVoiceTool({
      requester,
      toolName: 'get_booking_status',
      args: {},
    });
    const count = Array.isArray(result) ? result.length : 1;
    return {
      reply: `Found ${count} water tanker booking record(s) accessible to your account.`,
      data: result,
    };
  }

  if (q.includes('task') || q.includes('assign') || q.includes('कार्य')) {
    if (['GROUND_TEAM', 'LOCALITY_HEAD', 'ADMIN'].includes(requester.role)) {
      const { result } = await executeAuthorizedVoiceTool({
        requester,
        toolName: 'get_assigned_tasks',
        args: {},
      });
      return {
        reply: `Retrieved ${result.length} field assignment(s) scoped to your role.`,
        data: result,
      };
    }
  }

  if (q.includes('incident') || q.includes('leak') || q.includes('complaint') || q.includes('रिसाव')) {
    if (requester.role === 'GROUND_TEAM') {
      const { result } = await executeAuthorizedVoiceTool({
        requester,
        toolName: 'get_assigned_tasks',
        args: {},
      });
      return {
        reply: `You have ${result.length} assigned incident task(s). Specify an incident ID or ask to update task progress.`,
        data: result,
      };
    }
    const { result } = await executeAuthorizedVoiceTool({
      requester,
      toolName: 'get_my_incidents',
      args: {},
    });
    return {
      reply: `Retrieved ${result.length} incident record(s). To submit a new report, please provide category, description, address, coordinates, and confirm submission.`,
      data: result,
    };
  }

  return {
    reply:
      'I can help check incidents, tanker bookings, notifications, water indicators, or dashboard statistics. Please specify what you would like to check or perform.',
    data: null,
  };
};

/**
 * Logs a voice/text turn to an owned active conversation and optionally computes a fallback response.
 */
export const appendConversationMessage = async ({
  requester,
  conversationId,
  payload,
}) => {
  const conversation = await prisma.voiceConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, userId: true, status: true, expiresAt: true },
  });

  if (!conversation) {
    throw ApiError.notFound('Voice conversation not found');
  }

  if (conversation.userId !== requester.id) {
    throw ApiError.forbidden('You do not have access to this voice conversation');
  }

  if (conversation.status !== 'ACTIVE' || conversation.expiresAt <= new Date()) {
    throw ApiError.unauthorized('Voice session has expired or ended');
  }

  const userMsgId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.VOICE_MESSAGES);
  const userMessage = await prisma.voiceMessage.create({
    data: {
      id: userMsgId,
      conversationId,
      sender: payload.sender,
      inputMode: payload.inputMode,
      transcript: payload.transcript,
      toolName: payload.toolName ?? null,
      toolStatus: payload.toolStatus ?? null,
    },
  });

  let assistantMessage = null;
  let assistantData = null;

  if (payload.sender === 'USER' && payload.inputMode === 'TEXT') {
    const fallback = await buildFallbackTextReply({
      requester,
      transcript: payload.transcript,
    });
    assistantData = fallback.data;
    const assistantMsgId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.VOICE_MESSAGES);
    assistantMessage = await prisma.voiceMessage.create({
      data: {
        id: assistantMsgId,
        conversationId,
        sender: 'ASSISTANT',
        inputMode: 'TEXT',
        transcript: fallback.reply,
      },
    });
  }

  return {
    message: userMessage,
    assistantMessage,
    assistantData,
  };
};

/**
 * Ends an owned voice conversation.
 */
export const endVoiceConversation = async ({ requester, conversationId }) => {
  const conversation = await prisma.voiceConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, userId: true, status: true },
  });

  if (!conversation) {
    throw ApiError.notFound('Voice conversation not found');
  }

  if (conversation.userId !== requester.id) {
    throw ApiError.forbidden('You do not have access to this voice conversation');
  }

  return prisma.voiceConversation.update({
    where: { id: conversationId },
    data: {
      status: 'ENDED',
      endedAt: new Date(),
    },
  });
};
