import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import { assignGroundTeamToIncident } from '../services/assignment.service.js';
import {
  addIncidentMedia,
  assertIncidentAccess,
  createIncident,
  getIncidentById,
  getNearbyPublicIncidents,
  listIncidents,
  updateIncidentDetails,
  updateIncidentStatus,
} from '../services/incident.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * POST /api/v1/incidents
 */
export const createIncidentHandler = asyncHandler(async (req, res) => {
  const incident = await createIncident({
    requester: req.user,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.INCIDENT_CREATED,
    data: { incident },
  });
});

/**
 * GET /api/v1/incidents
 */
export const getIncidentsHandler = asyncHandler(async (req, res) => {
  const incidents = await listIncidents({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.INCIDENTS_FETCHED,
    data: { incidents },
  });
});

/**
 * GET /api/v1/incidents/:id
 */
export const getIncidentHandler = asyncHandler(async (req, res) => {
  const incident = await getIncidentById({
    requester: req.user,
    incidentId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.INCIDENT_FETCHED,
    data: { incident },
  });
});

/**
 * PATCH /api/v1/incidents/:id
 */
export const updateIncidentHandler = asyncHandler(async (req, res) => {
  const incident = await updateIncidentDetails({
    requester: req.user,
    incidentId: req.params.id,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.INCIDENT_UPDATED,
    data: { incident },
  });
});

/**
 * PATCH /api/v1/incidents/:id/status
 */
export const updateIncidentStatusHandler = asyncHandler(async (req, res) => {
  const incident = await updateIncidentStatus({
    requester: req.user,
    incidentId: req.params.id,
    nextStatus: req.body.status,
    note: req.body.note,
    duplicateOfId: req.body.duplicateOfId,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.INCIDENT_STATUS_UPDATED,
    data: { incident },
  });
});

/**
 * POST /api/v1/incidents/:id/assign
 */
export const assignIncidentHandler = asyncHandler(async (req, res) => {
  const assignment = await assignGroundTeamToIncident({
    requester: req.user,
    incidentId: req.params.id,
    groundTeamId: req.body.groundTeamId,
    priority: req.body.priority,
    note: req.body.note,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.ASSIGNMENT_CREATED,
    data: { assignment },
  });
});

/**
 * Pre-upload ownership/permission guard before parsing multipart streams.
 */
export const verifyIncidentMediaPermission = asyncHandler(async (req, res, next) => {
  await assertIncidentAccess({
    requester: req.user,
    incidentId: req.params.id,
  });
  return next();
});

/**
 * POST /api/v1/incidents/:id/media
 */
export const uploadIncidentMediaHandler = asyncHandler(async (req, res) => {
  const media = await addIncidentMedia({
    requester: req.user,
    incidentId: req.params.id,
    files: req.uploadedFiles,
    evidenceStage: req.body?.evidenceStage || 'REPORT',
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.MEDIA_UPLOADED,
    data: { media },
  });
});

/**
 * GET /api/v1/incidents/nearby
 */
export const getNearbyIncidentsHandler = asyncHandler(async (req, res) => {
  const result = await getNearbyPublicIncidents({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Nearby community incidents retrieved successfully',
    data: result,
  });
});
