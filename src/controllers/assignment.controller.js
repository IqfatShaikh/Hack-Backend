import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  getAssignmentDetails,
  listAssignments,
  submitAssignmentInspection,
  updateAssignmentStatus,
} from '../services/assignment.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * GET /api/v1/assignments
 */
export const getAssignmentsHandler = asyncHandler(async (req, res) => {
  const assignments = await listAssignments({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.ASSIGNMENTS_FETCHED,
    data: { assignments },
  });
});

/**
 * GET /api/v1/assignments/:id
 */
export const getAssignmentByIdHandler = asyncHandler(async (req, res) => {
  const assignment = await getAssignmentDetails(req.params.id);

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.ASSIGNMENT_FETCHED,
    data: { assignment },
  });
});

/**
 * PATCH /api/v1/assignments/:id/status
 */
export const updateAssignmentStatusHandler = asyncHandler(async (req, res) => {
  const assignment = await updateAssignmentStatus({
    requester: req.user,
    assignment: req.assignment,
    nextStatus: req.body.taskStatus,
    note: req.body.note,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.ASSIGNMENT_STATUS_UPDATED,
    data: { assignment },
  });
});

/**
 * POST /api/v1/assignments/:id/inspection
 */
export const submitInspectionHandler = asyncHandler(async (req, res) => {
  const assignment = await submitAssignmentInspection({
    requester: req.user,
    assignment: req.assignment,
    inspectionNotes: req.body.inspectionNotes,
    repairSummary: req.body.repairSummary,
    markCompleted: req.body.markCompleted,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.INSPECTION_RECORDED,
    data: { assignment },
  });
});
