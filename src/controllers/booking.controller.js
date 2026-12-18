import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  approveBooking,
  assignTankerAndTeam,
  cancelBooking,
  confirmDelivery,
  createBooking,
  dispatchBooking,
  getBookingById,
  getBookingHistory,
  listBookings,
  rejectBooking,
  updateBookingDetails,
} from '../services/booking.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * POST /api/v1/bookings
 */
export const createBookingHandler = asyncHandler(async (req, res) => {
  const booking = await createBooking({
    requester: req.user,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.BOOKING_CREATED,
    data: { booking },
  });
});

/**
 * GET /api/v1/bookings
 */
export const getBookingsHandler = asyncHandler(async (req, res) => {
  const bookings = await listBookings({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKINGS_FETCHED,
    data: { bookings },
  });
});

/**
 * GET /api/v1/bookings/:id
 */
export const getBookingByIdHandler = asyncHandler(async (req, res) => {
  const booking = await getBookingById({
    requester: req.user,
    bookingId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_FETCHED,
    data: { booking },
  });
});

/**
 * PATCH /api/v1/bookings/:id
 */
export const updateBookingHandler = asyncHandler(async (req, res) => {
  const booking = await updateBookingDetails({
    requester: req.user,
    bookingId: req.params.id,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_UPDATED,
    data: { booking },
  });
});

/**
 * POST /api/v1/bookings/:id/approve
 */
export const approveBookingHandler = asyncHandler(async (req, res) => {
  const booking = await approveBooking({
    requester: req.user,
    bookingId: req.params.id,
    note: req.body?.note,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_APPROVED,
    data: { booking },
  });
});

/**
 * POST /api/v1/bookings/:id/reject
 */
export const rejectBookingHandler = asyncHandler(async (req, res) => {
  const booking = await rejectBooking({
    requester: req.user,
    bookingId: req.params.id,
    reason: req.body.reason,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_REJECTED,
    data: { booking },
  });
});

/**
 * POST /api/v1/bookings/:id/assign
 */
export const assignBookingHandler = asyncHandler(async (req, res) => {
  const booking = await assignTankerAndTeam({
    requester: req.user,
    bookingId: req.params.id,
    tankerId: req.body.tankerId,
    groundTeamId: req.body.groundTeamId,
    note: req.body.note,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_ASSIGNED,
    data: { booking },
  });
});

/**
 * POST /api/v1/bookings/:id/dispatch
 */
export const dispatchBookingHandler = asyncHandler(async (req, res) => {
  const booking = await dispatchBooking({
    requester: req.user,
    bookingId: req.params.id,
    note: req.body?.note,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_DISPATCHED,
    data: { booking },
  });
});

/**
 * POST /api/v1/bookings/:id/delivery
 */
export const confirmDeliveryHandler = asyncHandler(async (req, res) => {
  const result = await confirmDelivery({
    requester: req.user,
    bookingId: req.params.id,
    deliveredQuantity: req.body.deliveredQuantity,
    remarks: req.body.remarks,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_DELIVERED,
    data: result,
  });
});

/**
 * POST /api/v1/bookings/:id/cancel
 */
export const cancelBookingHandler = asyncHandler(async (req, res) => {
  const booking = await cancelBooking({
    requester: req.user,
    bookingId: req.params.id,
    reason: req.body.reason,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_CANCELLED,
    data: { booking },
  });
});

/**
 * GET /api/v1/bookings/:id/history
 */
export const getBookingHistoryHandler = asyncHandler(async (req, res) => {
  const history = await getBookingHistory({
    requester: req.user,
    bookingId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.BOOKING_HISTORY_FETCHED,
    data: { history },
  });
});
