import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  getSensorById,
  getSensorHealth,
  getSensorHealthSummary,
  listSensors,
  registerSensor,
  rotateDeviceToken,
  updateSensor,
  updateSensorStatus,
  upsertSensorThreshold,
} from '../services/sensor.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const createSensorHandler = asyncHandler(async (req, res) => {
  const result = await registerSensor(req.body);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.SENSOR_CREATED,
    data: result,
  });
});

export const listSensorsHandler = asyncHandler(async (req, res) => {
  const sensors = await listSensors({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSORS_FETCHED,
    data: { sensors },
  });
});

export const getSensorByIdHandler = asyncHandler(async (req, res) => {
  const sensor = await getSensorById({
    requester: req.user,
    sensorId: req.params.id,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_FETCHED,
    data: { sensor },
  });
});

export const updateSensorHandler = asyncHandler(async (req, res) => {
  const sensor = await updateSensor({
    sensorId: req.params.id,
    payload: req.body,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_UPDATED,
    data: { sensor },
  });
});

export const updateSensorStatusHandler = asyncHandler(async (req, res) => {
  const sensor = await updateSensorStatus({
    sensorId: req.params.id,
    deviceStatus: req.body.deviceStatus,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_STATUS_UPDATED,
    data: { sensor },
  });
});

export const rotateDeviceTokenHandler = asyncHandler(async (req, res) => {
  const credentials = await rotateDeviceToken(req.params.id);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_TOKEN_ROTATED,
    data: { deviceCredentials: credentials },
  });
});

export const upsertThresholdHandler = asyncHandler(async (req, res) => {
  const threshold = await upsertSensorThreshold({
    sensorId: req.params.id,
    payload: req.body,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_THRESHOLD_SAVED,
    data: { threshold },
  });
});

export const getSensorHealthHandler = asyncHandler(async (req, res) => {
  const health = await getSensorHealth({
    requester: req.user,
    sensorId: req.params.id,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_HEALTH_FETCHED,
    data: { health },
  });
});

export const getSensorHealthSummaryHandler = asyncHandler(async (req, res) => {
  const summary = await getSensorHealthSummary();
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.SENSOR_HEALTH_SUMMARY_FETCHED,
    data: { summary },
  });
});
