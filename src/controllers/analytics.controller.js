import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  getAdminIncidents,
  getAdminLocalityComparison,
  getAdminOverview,
  getAdminSensors,
  getAdminTankers,
  getAdminTrends,
  getAdminWater,
  getCitizenBookings,
  getCitizenIncidents,
  getCitizenLocalityWater,
  getCitizenOverview,
  getGroundTeamAssignments,
  getGroundTeamDeliveries,
  getGroundTeamOverview,
  getGroundTeamPerformance,
  getLocalityIncidents,
  getLocalityOverview,
  getLocalitySensors,
  getLocalityTankers,
  getLocalityTrends,
  getLocalityWater,
} from '../services/dashboard.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const respondAnalytics = (res, data) =>
  sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.ANALYTICS_FETCHED,
    data,
  });

// Admin
export const adminOverviewHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminOverview({ filters: req.query }))
);
export const adminIncidentsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminIncidents({ filters: req.query }))
);
export const adminTankersHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminTankers({ filters: req.query }))
);
export const adminSensorsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminSensors({ filters: req.query }))
);
export const adminWaterHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminWater({ filters: req.query }))
);
export const adminLocalitiesHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminLocalityComparison({ filters: req.query }))
);
export const adminTrendsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getAdminTrends({ filters: req.query }))
);

// Locality Head
export const localityOverviewHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getLocalityOverview({ requester: req.user, filters: req.query }))
);
export const localityIncidentsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getLocalityIncidents({ requester: req.user, filters: req.query }))
);
export const localityTankersHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getLocalityTankers({ requester: req.user, filters: req.query }))
);
export const localitySensorsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getLocalitySensors({ requester: req.user, filters: req.query }))
);
export const localityWaterHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getLocalityWater({ requester: req.user, filters: req.query }))
);
export const localityTrendsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getLocalityTrends({ requester: req.user, filters: req.query }))
);

// Ground Team
export const groundTeamOverviewHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getGroundTeamOverview({ requester: req.user, filters: req.query }))
);
export const groundTeamAssignmentsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getGroundTeamAssignments({ requester: req.user, filters: req.query }))
);
export const groundTeamPerformanceHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getGroundTeamPerformance({ requester: req.user, filters: req.query }))
);
export const groundTeamDeliveriesHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getGroundTeamDeliveries({ requester: req.user, filters: req.query }))
);

// Citizen
export const citizenOverviewHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getCitizenOverview({ requester: req.user }))
);
export const citizenIncidentsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getCitizenIncidents({ requester: req.user, filters: req.query }))
);
export const citizenBookingsHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getCitizenBookings({ requester: req.user, filters: req.query }))
);
export const citizenLocalityWaterHandler = asyncHandler(async (req, res) =>
  respondAnalytics(res, await getCitizenLocalityWater({ requester: req.user, filters: req.query }))
);
