import { HTTP_STATUS } from '../constants/httpStatus.js';
import {
  addPublicComplaintFollowUp,
  createPublicComplaint,
  getPublicComplaintById,
  listMyPublicComplaints,
  listOfficialAuthorities,
  updatePublicComplaintReference,
  updatePublicComplaintStatus,
} from '../services/publicComplaint.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getAuthoritiesHandler = (req, res) => {
  const authorities = listOfficialAuthorities();
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Official water grievance authorities fetched successfully',
    data: { authorities },
  });
};

export const createPublicComplaintHandler = asyncHandler(async (req, res) => {
  const complaint = await createPublicComplaint({
    requester: req.user,
    payload: req.body,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: 'Public complaint tracking record created successfully',
    data: { complaint },
  });
});

export const getMyPublicComplaintsHandler = asyncHandler(async (req, res) => {
  const complaints = await listMyPublicComplaints({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Public complaints retrieved successfully',
    data: { complaints },
  });
});

export const getPublicComplaintByIdHandler = asyncHandler(async (req, res) => {
  const complaint = await getPublicComplaintById({
    requester: req.user,
    complaintId: req.params.id,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Public complaint details fetched successfully',
    data: { complaint },
  });
});

export const updateComplaintReferenceHandler = asyncHandler(async (req, res) => {
  const complaint = await updatePublicComplaintReference({
    requester: req.user,
    complaintId: req.params.id,
    externalReferenceNumber: req.body.externalReferenceNumber,
    submittedAt: req.body.submittedAt,
    remarks: req.body.remarks,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'External complaint reference updated successfully',
    data: { complaint },
  });
});

export const addComplaintFollowUpHandler = asyncHandler(async (req, res) => {
  const complaint = await addPublicComplaintFollowUp({
    requester: req.user,
    complaintId: req.params.id,
    remarks: req.body.remarks,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Follow-up remark recorded successfully',
    data: { complaint },
  });
});

export const updateComplaintStatusHandler = asyncHandler(async (req, res) => {
  const complaint = await updatePublicComplaintStatus({
    requester: req.user,
    complaintId: req.params.id,
    submissionStatus: req.body.submissionStatus,
    remarks: req.body.remarks,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Public complaint status updated successfully',
    data: { complaint },
  });
});
