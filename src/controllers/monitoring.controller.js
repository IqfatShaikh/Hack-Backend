import { HTTP_STATUS } from '../constants/httpStatus.js';
import {
  getLiveActiveAlerts,
  getLiveActivityFeed,
  getLiveLatestSensorReadings,
  getLiveLocalityMonitoring,
  getLiveMonitoringOverview,
} from '../services/monitoring.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const monitoringOverviewHandler = asyncHandler(async (req, res) => {
  const data = await getLiveMonitoringOverview({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Live monitoring overview retrieved successfully',
    data,
  });
});

export const monitoringLatestSensorsHandler = asyncHandler(async (req, res) => {
  const data = await getLiveLatestSensorReadings({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Latest live sensor readings retrieved successfully',
    data,
  });
});

export const monitoringActiveAlertsHandler = asyncHandler(async (req, res) => {
  const data = await getLiveActiveAlerts({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Active monitoring alerts retrieved successfully',
    data,
  });
});

export const monitoringActivityHandler = asyncHandler(async (req, res) => {
  const data = await getLiveActivityFeed({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Live operational activity feed retrieved successfully',
    data,
  });
});

export const monitoringLocalityHandler = asyncHandler(async (req, res) => {
  const data = await getLiveLocalityMonitoring({
    requester: req.user,
    localityId: req.params.localityId,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Locality live monitoring snapshot retrieved successfully',
    data,
  });
});
