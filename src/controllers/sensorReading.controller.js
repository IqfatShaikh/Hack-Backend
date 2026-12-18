import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  acknowledgeSensorAlert,
  getSensorAlertById,
  getSensorAlertSuggestedIncidents,
  listSensorAlerts,
  reviewSensorAlertAnomaly,
} from '../services/sensorAlert.service.js';
import {
  getLatestSensorReading,
  getSensorReadingHistory,
  ingestAuthenticatedDeviceReading,
  ingestSimulatedReading,
  listReadings,
} from '../services/sensorReading.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const ingestDeviceReadingHandler = asyncHandler(async (req, res) => {
  const result = await ingestAuthenticatedDeviceReading({
    device: req.device,
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: result.duplicate ? HTTP_STATUS.OK : HTTP_STATUS.CREATED,
    message: result.duplicate
      ? API_MESSAGES.READING_DUPLICATE_IGNORED
      : API_MESSAGES.READING_INGESTED,
    data: result,
  });
});

export const simulateReadingHandler = asyncHandler(async (req, res) => {
  const result = await ingestSimulatedReading({
    payload: req.body,
  });

  return sendSuccess(res, {
    statusCode: result.duplicate ? HTTP_STATUS.OK : HTTP_STATUS.CREATED,
    message: result.duplicate
      ? API_MESSAGES.READING_DUPLICATE_IGNORED
      : API_MESSAGES.READING_INGESTED,
    data: result,
  });
});

export const listReadingsHandler = asyncHandler(async (req, res) => {
  const result = await listReadings({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.READINGS_FETCHED,
    data: result,
  });
});

export const getSensorReadingsHandler = asyncHandler(async (req, res) => {
  const result = await getSensorReadingHistory({
    requester: req.user,
    sensorId: req.params.id,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.READINGS_FETCHED,
    data: result,
  });
});

export const getLatestSensorReadingHandler = asyncHandler(async (req, res) => {
  const reading = await getLatestSensorReading({
    requester: req.user,
    sensorId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LATEST_READING_FETCHED,
    data: { reading },
  });
});

export const listSensorAlertsHandler = asyncHandler(async (req, res) => {
  const result = await listSensorAlerts({
    requester: req.user,
    filters: req.query,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_ALERTS_FETCHED,
    data: result,
  });
});

export const getSensorAlertByIdHandler = asyncHandler(async (req, res) => {
  const alert = await getSensorAlertById({
    requester: req.user,
    alertId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_ALERT_FETCHED,
    data: { alert },
  });
});

export const acknowledgeSensorAlertHandler = asyncHandler(async (req, res) => {
  const alert = await acknowledgeSensorAlert({
    requester: req.user,
    alertId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_ALERT_ACKNOWLEDGED,
    data: { alert },
  });
});

export const getSuggestedIncidentsForAlertHandler = asyncHandler(async (req, res) => {
  const result = await getSensorAlertSuggestedIncidents({
    requester: req.user,
    alertId: req.params.id,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Candidate incident associations fetched successfully',
    data: result,
  });
});

export const reviewSensorAlertAnomalyHandler = asyncHandler(async (req, res) => {
  const alert = await reviewSensorAlertAnomaly({
    requester: req.user,
    alertId: req.params.id,
    humanReviewStatus: req.body.humanReviewStatus,
    reviewNote: req.body.reviewNote,
    suggestedIncidentId: req.body.suggestedIncidentId,
  });

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Sensor anomaly human review recorded successfully',
    data: { alert },
  });
});
