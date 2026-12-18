import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  assignLocalityHead,
  createLocality,
  getLocalityById,
  listLocalities,
  updateLocality,
} from '../services/locality.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * GET /api/v1/localities
 * Lists localities scoped to the caller's role.
 */
export const getLocalities = asyncHandler(async (req, res) => {
  const localities = await listLocalities({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LOCALITIES_FETCHED,
    data: { localities },
  });
});

/**
 * POST /api/v1/localities
 * Admin-only endpoint to create a new locality.
 */
export const createLocalityHandler = asyncHandler(async (req, res) => {
  const locality = await createLocality(req.body);

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.LOCALITY_CREATED,
    data: { locality },
  });
});

/**
 * GET /api/v1/localities/:id
 * Retrieves locality details respecting locality scope and role privacy rules.
 */
export const getLocality = asyncHandler(async (req, res) => {
  const locality = await getLocalityById({
    requester: req.user,
    localityId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LOCALITY_FETCHED,
    data: { locality },
  });
});

/**
 * PATCH /api/v1/localities/:id
 * Admin-only endpoint to update locality details.
 */
export const updateLocalityHandler = asyncHandler(async (req, res) => {
  const locality = await updateLocality({
    localityId: req.params.id,
    name: req.body.name,
    description: req.body.description,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LOCALITY_UPDATED,
    data: { locality },
  });
});

/**
 * PATCH /api/v1/localities/:id/assign-head
 * Admin-only endpoint to assign or unassign a Locality Head.
 */
export const assignHeadHandler = asyncHandler(async (req, res) => {
  const locality = await assignLocalityHead({
    localityId: req.params.id,
    localityHeadId: req.body.localityHeadId,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LOCALITY_HEAD_ASSIGNED,
    data: { locality },
  });
});
