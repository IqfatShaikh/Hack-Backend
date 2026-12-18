import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  checkTankerAvailability,
  getTankerById,
  listTankers,
  registerTanker,
  updateTanker,
  updateTankerStatus,
} from '../services/tanker.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * POST /api/v1/tankers
 */
export const createTankerHandler = asyncHandler(async (req, res) => {
  const tanker = await registerTanker({
    requester: req.user,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.TANKER_CREATED,
    data: { tanker },
  });
});

/**
 * GET /api/v1/tankers
 */
export const getTankersHandler = asyncHandler(async (req, res) => {
  const tankers = await listTankers({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.TANKERS_FETCHED,
    data: { tankers },
  });
});

/**
 * GET /api/v1/tankers/availability
 */
export const checkTankerAvailabilityHandler = asyncHandler(async (req, res) => {
  const tankers = await checkTankerAvailability({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.TANKER_AVAILABILITY_FETCHED,
    data: { tankers },
  });
});

/**
 * GET /api/v1/tankers/:id
 */
export const getTankerByIdHandler = asyncHandler(async (req, res) => {
  const tanker = await getTankerById({
    requester: req.user,
    tankerId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.TANKER_FETCHED,
    data: { tanker },
  });
});

/**
 * PATCH /api/v1/tankers/:id
 */
export const updateTankerHandler = asyncHandler(async (req, res) => {
  const tanker = await updateTanker({
    tankerId: req.params.id,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.TANKER_UPDATED,
    data: { tanker },
  });
});

/**
 * PATCH /api/v1/tankers/:id/status
 */
export const updateTankerStatusHandler = asyncHandler(async (req, res) => {
  const tanker = await updateTankerStatus({
    requester: req.user,
    tankerId: req.params.id,
    availabilityStatus: req.body.availabilityStatus,
    note: req.body.note,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.TANKER_STATUS_UPDATED,
    data: { tanker },
  });
});
