import { Router } from 'express';
import {
  adminIncidentsHandler,
  adminLocalitiesHandler,
  adminOverviewHandler,
  adminSensorsHandler,
  adminTankersHandler,
  adminTrendsHandler,
  adminWaterHandler,
  citizenBookingsHandler,
  citizenIncidentsHandler,
  citizenLocalityWaterHandler,
  citizenOverviewHandler,
  groundTeamAssignmentsHandler,
  groundTeamDeliveriesHandler,
  groundTeamOverviewHandler,
  groundTeamPerformanceHandler,
  localityIncidentsHandler,
  localityOverviewHandler,
  localitySensorsHandler,
  localityTankersHandler,
  localityTrendsHandler,
  localityWaterHandler,
} from '../controllers/analytics.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  analyticsQuerySchema,
  incidentAnalyticsQuerySchema,
  tankerAnalyticsQuerySchema,
} from '../validations/analytics.validation.js';

const router = Router();

router.use(authenticate);

// ============================================================================
// ADMIN ANALYTICS (/api/v1/analytics/admin/*)
// ============================================================================
router.get('/admin/overview', authorizeRoles(ROLES.ADMIN), validate(analyticsQuerySchema), adminOverviewHandler);
router.get('/admin/incidents', authorizeRoles(ROLES.ADMIN), validate(incidentAnalyticsQuerySchema), adminIncidentsHandler);
router.get('/admin/tankers', authorizeRoles(ROLES.ADMIN), validate(tankerAnalyticsQuerySchema), adminTankersHandler);
router.get('/admin/sensors', authorizeRoles(ROLES.ADMIN), validate(analyticsQuerySchema), adminSensorsHandler);
router.get('/admin/water', authorizeRoles(ROLES.ADMIN), validate(analyticsQuerySchema), adminWaterHandler);
router.get('/admin/localities', authorizeRoles(ROLES.ADMIN), validate(analyticsQuerySchema), adminLocalitiesHandler);
router.get('/admin/trends', authorizeRoles(ROLES.ADMIN), validate(analyticsQuerySchema), adminTrendsHandler);

// ============================================================================
// LOCALITY HEAD ANALYTICS (/api/v1/analytics/locality/*)
// ============================================================================
router.get('/locality/overview', authorizeRoles(ROLES.LOCALITY_HEAD), validate(analyticsQuerySchema), localityOverviewHandler);
router.get('/locality/incidents', authorizeRoles(ROLES.LOCALITY_HEAD), validate(incidentAnalyticsQuerySchema), localityIncidentsHandler);
router.get('/locality/tankers', authorizeRoles(ROLES.LOCALITY_HEAD), validate(tankerAnalyticsQuerySchema), localityTankersHandler);
router.get('/locality/sensors', authorizeRoles(ROLES.LOCALITY_HEAD), validate(analyticsQuerySchema), localitySensorsHandler);
router.get('/locality/water', authorizeRoles(ROLES.LOCALITY_HEAD), validate(analyticsQuerySchema), localityWaterHandler);
router.get('/locality/trends', authorizeRoles(ROLES.LOCALITY_HEAD), validate(analyticsQuerySchema), localityTrendsHandler);

// ============================================================================
// GROUND TEAM ANALYTICS (/api/v1/analytics/ground-team/*)
// ============================================================================
router.get('/ground-team/overview', authorizeRoles(ROLES.GROUND_TEAM), validate(analyticsQuerySchema), groundTeamOverviewHandler);
router.get('/ground-team/assignments', authorizeRoles(ROLES.GROUND_TEAM), validate(analyticsQuerySchema), groundTeamAssignmentsHandler);
router.get('/ground-team/performance', authorizeRoles(ROLES.GROUND_TEAM), validate(analyticsQuerySchema), groundTeamPerformanceHandler);
router.get('/ground-team/deliveries', authorizeRoles(ROLES.GROUND_TEAM), validate(analyticsQuerySchema), groundTeamDeliveriesHandler);

// ============================================================================
// CITIZEN ANALYTICS (/api/v1/analytics/citizen/*)
// ============================================================================
router.get('/citizen/overview', authorizeRoles(ROLES.CITIZEN), validate(analyticsQuerySchema), citizenOverviewHandler);
router.get('/citizen/incidents', authorizeRoles(ROLES.CITIZEN), validate(incidentAnalyticsQuerySchema), citizenIncidentsHandler);
router.get('/citizen/bookings', authorizeRoles(ROLES.CITIZEN), validate(tankerAnalyticsQuerySchema), citizenBookingsHandler);
router.get('/citizen/locality-water', authorizeRoles(ROLES.CITIZEN), validate(analyticsQuerySchema), citizenLocalityWaterHandler);

export default router;
