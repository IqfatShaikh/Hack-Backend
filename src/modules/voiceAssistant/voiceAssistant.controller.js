import { HTTP_STATUS } from '../../constants/httpStatus.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import {
  appendConversationMessage,
  endVoiceConversation,
  getConversationDetails,
  listUserConversations,
} from './voiceAssistant.service.js';
import { createVoiceSession } from './voiceSession.service.js';
import { executeAuthorizedVoiceTool } from './voiceTools.service.js';

export const createVoiceSessionHandler = asyncHandler(async (req, res) => {
  const data = await createVoiceSession({
    requester: req.user,
    language: req.body?.language || 'en',
    requireRealtime: req.body?.requireRealtime || false,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: 'AQUANEX voice assistant session initialized',
    data,
  });
});

export const executeVoiceToolHandler = asyncHandler(async (req, res) => {
  const data = await executeAuthorizedVoiceTool({
    requester: req.user,
    conversationId: req.body.conversationId,
    toolName: req.body.toolName,
    args: req.body.args,
    confirmed: req.body.confirmed,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: `Voice tool '${req.body.toolName}' executed successfully`,
    data,
  });
});

export const listVoiceConversationsHandler = asyncHandler(async (req, res) => {
  const page = Number.parseInt(req.query.page || '1', 10) || 1;
  const limit = Math.min(Number.parseInt(req.query.limit || '20', 10) || 20, 50);

  const data = await listUserConversations({
    userId: req.user.id,
    page,
    limit,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Voice conversations retrieved successfully',
    data,
  });
});

export const getVoiceConversationHandler = asyncHandler(async (req, res) => {
  const conversation = await getConversationDetails({
    requester: req.user,
    conversationId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Voice conversation retrieved successfully',
    data: { conversation },
  });
});

export const appendVoiceMessageHandler = asyncHandler(async (req, res) => {
  const data = await appendConversationMessage({
    requester: req.user,
    conversationId: req.params.id,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: 'Voice message processed successfully',
    data,
  });
});

export const endVoiceConversationHandler = asyncHandler(async (req, res) => {
  const conversation = await endVoiceConversation({
    requester: req.user,
    conversationId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Voice conversation ended successfully',
    data: { conversation },
  });
});
