import { HTTP_STATUS } from '../constants/httpStatus.js';
import {
  analyzeIncidentRisk,
  analyzeSensorPatternRisk,
  getIncidentAnalyses,
  listAiAnalyses,
  reviewAiAnalysis,
} from '../services/aiRisk.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const analyzeIncidentHandler = asyncHandler(async (req, res) => {
  const analysis = await analyzeIncidentRisk({
    requester: req.user,
    incidentId: req.params.incidentId,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: 'AI incident risk analysis generated successfully',
    data: { analysis },
  });
});

export const analyzeSensorHandler = asyncHandler(async (req, res) => {
  const analysis = await analyzeSensorPatternRisk({
    requester: req.user,
    sensorId: req.params.sensorId,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: 'AI sensor pattern analysis generated successfully',
    data: { analysis },
  });
});

export const getIncidentAnalysisHandler = asyncHandler(async (req, res) => {
  const analyses = await getIncidentAnalyses({
    requester: req.user,
    incidentId: req.params.incidentId,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Incident AI analyses retrieved successfully',
    data: { analyses },
  });
});

export const listAiAnalysesHandler = asyncHandler(async (req, res) => {
  const result = await listAiAnalyses({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'AI analyses retrieved successfully',
    data: result,
  });
});

export const reviewAiAnalysisHandler = asyncHandler(async (req, res) => {
  const analysis = await reviewAiAnalysis({
    requester: req.user,
    analysisId: req.params.analysisId,
    reviewStatus: req.body.reviewStatus,
    reviewNote: req.body.reviewNote,
    applySuggestedPriority: req.body.applySuggestedPriority,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'AI analysis review recorded successfully',
    data: { analysis },
  });
});
