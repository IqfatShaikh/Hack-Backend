import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../../utils/idGenerator.js';
import { INCIDENT_CATEGORIES, INCIDENT_STATUS_LIST, ASSIGNMENT_STATUS_LIST } from '../../constants/incidents.js';
import { ROLES } from '../../constants/roles.js';
import { TANKER_TYPES } from '../../constants/tankers.js';
import { getIncidentAnalyses } from '../../services/aiRisk.service.js';
import {
  assignGroundTeamToIncident,
  getAssignmentDetails,
  listAssignments,
  submitAssignmentInspection,
  updateAssignmentStatus,
} from '../../services/assignment.service.js';
import {
  cancelBooking,
  createBooking,
  getBookingById,
  listBookings,
} from '../../services/booking.service.js';
import {
  getAdminOverview,
  getAdminWater,
  getCitizenLocalityWater,
  getCitizenOverview,
  getGroundTeamOverview,
  getLocalityOverview,
  getLocalityWater,
} from '../../services/dashboard.service.js';
import {
  createIncident,
  getIncidentById,
  getNearbyPublicIncidents,
  listIncidents,
  updateIncidentStatus,
} from '../../services/incident.service.js';
import { getLiveActiveAlerts, getLiveLatestSensorReadings } from '../../services/monitoring.service.js';
import { getUserNotifications } from '../../services/notification.service.js';
import { checkTankerAvailability } from '../../services/tanker.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { VOICE_TOOLS_BY_ROLE } from './voiceAssistant.prompt.js';

export const CONSEQUENTIAL_VOICE_TOOLS = new Set([
  'createWaterLeakageReport',
  'createTankerBooking',
  'report_incident',
  'update_task_status',
  'submit_inspection',
  'assign_incident_team',
  'update_incident_status',
  'create_tanker_booking',
  'cancel_booking',
]);

const TOOL_ARG_SCHEMAS = {
  report_incident: z
    .object({
      category: z.enum(INCIDENT_CATEGORIES),
      description: z.string().trim().min(10).max(3000),
      address: z.string().trim().min(3).max(255),
      latitude: z.coerce.number().min(-90).max(90),
      longitude: z.coerce.number().min(-180).max(180),
      locationSource: z.enum(['GPS', 'MANUAL']).optional().default('MANUAL'),
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  get_my_incidents: z
    .object({
      status: z.enum(INCIDENT_STATUS_LIST).optional(),
      unresolvedOnly: z.boolean().optional(),
    })
    .strict(),
  get_incident_status: z
    .object({
      incidentId: z.coerce.number().int().positive(),
    })
    .strict(),
  get_nearby_incidents: z
    .object({
      latitude: z.coerce.number().min(-90).max(90),
      longitude: z.coerce.number().min(-180).max(180),
      radiusKm: z.coerce.number().min(0.1).max(50).optional().default(5),
      category: z.enum(INCIDENT_CATEGORIES).optional(),
    })
    .strict(),
  get_assigned_tasks: z
    .object({
      taskStatus: z.enum(ASSIGNMENT_STATUS_LIST).optional(),
    })
    .strict(),
  update_task_status: z
    .object({
      assignmentId: z.coerce.number().int().positive(),
      taskStatus: z.enum(ASSIGNMENT_STATUS_LIST),
      note: z.string().trim().max(1000).optional(),
    })
    .strict(),
  submit_inspection: z
    .object({
      assignmentId: z.coerce.number().int().positive(),
      inspectionNotes: z.string().trim().min(5).max(3000),
      repairSummary: z.string().trim().min(5).max(3000).optional(),
      markCompleted: z.boolean().optional().default(false),
    })
    .strict(),
  assign_incident_team: z
    .object({
      incidentId: z.coerce.number().int().positive(),
      groundTeamId: z.coerce.number().int().positive(),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
      note: z.string().trim().max(1000).optional(),
    })
    .strict(),
  update_incident_status: z
    .object({
      incidentId: z.coerce.number().int().positive(),
      status: z.enum(INCIDENT_STATUS_LIST),
      note: z.string().trim().max(1000).optional(),
      duplicateOfId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  create_tanker_booking: z
    .object({
      tankerType: z.enum(TANKER_TYPES).optional().default('POTABLE'),
      quantity: z.coerce.number().positive().max(1000000),
      deliveryAddress: z.string().trim().min(5).max(255),
      requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      requestedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
      reason: z.string().trim().min(5).max(2000),
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional(),
    })
    .strict(),
  get_booking_status: z
    .object({
      bookingId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  cancel_booking: z
    .object({
      bookingId: z.coerce.number().int().positive(),
      reason: z.string().trim().min(5).max(1000),
    })
    .strict(),
  get_notifications: z
    .object({
      isRead: z.boolean().optional(),
      limit: z.coerce.number().int().min(1).max(20).optional().default(10),
    })
    .strict(),
  get_latest_sensor_readings: z
    .object({
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  get_active_sensor_alerts: z
    .object({
      severity: z.enum(['WARNING', 'CRITICAL']).optional(),
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  get_dashboard_statistics: z.object({}).strict(),
  get_locality_water_data: z.object({}).strict(),
  get_ai_incident_summary: z
    .object({
      incidentId: z.coerce.number().int().positive(),
    })
    .strict(),
  // Unified CamelCase Gemini Live tool schemas (reusing identical validation bounds)
  getWaterDashboardSummary: z.object({}).strict(),
  getNearbyWaterIncidents: z
    .object({
      latitude: z.coerce.number().min(-90).max(90),
      longitude: z.coerce.number().min(-180).max(180),
      radiusKm: z.coerce.number().min(0.1).max(50).optional().default(5),
      category: z.enum(INCIDENT_CATEGORIES).optional(),
    })
    .strict(),
  getIncidentDetails: z
    .object({
      incidentId: z.coerce.number().int().positive(),
    })
    .strict(),
  getIncidentStatus: z
    .object({
      incidentId: z.coerce.number().int().positive(),
    })
    .strict(),
  createWaterLeakageReport: z
    .object({
      category: z.enum(INCIDENT_CATEGORIES),
      description: z.string().trim().min(10).max(3000),
      address: z.string().trim().min(3).max(255),
      latitude: z.coerce.number().min(-90).max(90),
      longitude: z.coerce.number().min(-180).max(180),
      locationSource: z.enum(['GPS', 'MANUAL']).optional().default('MANUAL'),
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  getWaterQualityReadings: z
    .object({
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  getWaterLevelReadings: z
    .object({
      localityId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
  getAvailableTankers: z
    .object({
      localityId: z.coerce.number().int().positive().optional(),
      tankerType: z.enum(TANKER_TYPES).optional(),
    })
    .strict(),
  createTankerBooking: z
    .object({
      tankerType: z.enum(TANKER_TYPES).optional().default('POTABLE'),
      quantity: z.coerce.number().positive().max(1000000),
      deliveryAddress: z.string().trim().min(5).max(255),
      requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      requestedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
      reason: z.string().trim().min(5).max(2000),
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional(),
    })
    .strict(),
  getMyNotifications: z
    .object({
      isRead: z.boolean().optional(),
      limit: z.coerce.number().int().min(1).max(20).optional().default(10),
    })
    .strict(),
};

const buildConfirmationSummary = (toolName, args) => {
  switch (toolName) {
    case 'createWaterLeakageReport':
    case 'report_incident':
      return `Submit ${args.category} incident at "${args.address}"?`;
    case 'createTankerBooking':
    case 'create_tanker_booking':
      return `Book ${args.quantity}L ${args.tankerType} tanker for ${args.requestedDate} ${args.requestedTime} at "${args.deliveryAddress}"?`;
    case 'cancel_booking':
      return `Cancel tanker booking #${args.bookingId} (${args.reason})?`;
    case 'update_task_status':
      return `Update assignment #${args.assignmentId} status to ${args.taskStatus}?`;
    case 'submit_inspection':
      return `Submit inspection for assignment #${args.assignmentId}${args.markCompleted ? ' and mark task COMPLETED' : ''}?`;
    case 'assign_incident_team':
      return `Assign ground team user #${args.groundTeamId} to incident #${args.incidentId}?`;
    case 'update_incident_status':
      return `Change incident #${args.incidentId} status to ${args.status}?`;
    default:
      return `Confirm executing ${toolName}?`;
  }
};

/**
 * Executes an authorized AQUANEX server-side tool strictly bound to the authenticated req.user context.
 * Never trusts AI-supplied user IDs, roles, or unconfirmed mutations.
 */
export const executeAuthorizedVoiceTool = async ({
  requester,
  conversationId,
  toolName,
  args = {},
  confirmed = false,
}) => {
  // 1. Validate optional conversation ownership & expiration
  let activeConversation = null;
  if (conversationId) {
    activeConversation = await prisma.voiceConversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userId: true, status: true, expiresAt: true },
    });
    if (!activeConversation || activeConversation.userId !== requester.id) {
      throw ApiError.forbidden('You do not have access to this voice conversation');
    }
    if (activeConversation.status !== 'ACTIVE' || activeConversation.expiresAt <= new Date()) {
      throw ApiError.unauthorized('Voice session has expired or ended');
    }
  }

  // 2. Enforce RBAC using trusted server-side user role
  const allowedTools = VOICE_TOOLS_BY_ROLE[requester.role] || [];
  if (!TOOL_ARG_SCHEMAS[toolName]) {
    throw ApiError.badRequest(`Unsupported voice tool: ${toolName}`);
  }
  if (!allowedTools.includes(toolName)) {
    throw ApiError.forbidden(`Role ${requester.role} is not permitted to invoke ${toolName}`);
  }

  // 3. Validate tool arguments strictly with Zod
  const parsed = TOOL_ARG_SCHEMAS[toolName].safeParse(args);
  if (!parsed.success) {
    throw ApiError.badRequest(
      'Invalid voice tool arguments',
      parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))
    );
  }
  const cleanArgs = parsed.data;

  // 4. Enforce explicit confirmation gate for consequential actions
  if (CONSEQUENTIAL_VOICE_TOOLS.has(toolName) && !confirmed) {
    throw ApiError.badRequest('Explicit user confirmation is required before executing this action', {
      confirmationRequired: true,
      toolName,
      confirmationPrompt: buildConfirmationSummary(toolName, cleanArgs),
    });
  }

  // 5. Execute existing AQUANEX service (zero duplicated business logic)
  let result;
  switch (toolName) {
    case 'createWaterLeakageReport':
    case 'report_incident':
      result = await createIncident({
        requester,
        payload: { ...cleanArgs, source: 'CITIZEN_APP' },
      });
      break;
    case 'get_my_incidents':
      result = await listIncidents({ requester, filters: cleanArgs });
      break;
    case 'getIncidentDetails':
    case 'getIncidentStatus':
    case 'get_incident_status':
      result = await getIncidentById({ requester, incidentId: cleanArgs.incidentId });
      break;
    case 'getNearbyWaterIncidents':
    case 'get_nearby_incidents':
      result = await getNearbyPublicIncidents({ requester, filters: cleanArgs });
      break;
    case 'get_assigned_tasks':
      result = await listAssignments({ requester, filters: cleanArgs });
      break;
    case 'update_task_status': {
      const assignment = await getAssignmentDetails(cleanArgs.assignmentId);
      if (requester.role === ROLES.GROUND_TEAM && assignment.groundTeamId !== requester.id) {
        throw ApiError.forbidden('You do not have access to this assignment task');
      }
      if (
        requester.role === ROLES.LOCALITY_HEAD &&
        !(requester.headedLocalityIds || []).includes(assignment.incident.localityId)
      ) {
        throw ApiError.forbidden('You do not have access to the requested locality');
      }
      result = await updateAssignmentStatus({
        requester,
        assignment,
        nextStatus: cleanArgs.taskStatus,
        note: cleanArgs.note,
      });
      break;
    }
    case 'submit_inspection': {
      const assignment = await getAssignmentDetails(cleanArgs.assignmentId);
      if (requester.role === ROLES.GROUND_TEAM && assignment.groundTeamId !== requester.id) {
        throw ApiError.forbidden('You do not have access to this assignment task');
      }
      result = await submitAssignmentInspection({
        requester,
        assignment,
        inspectionNotes: cleanArgs.inspectionNotes,
        repairSummary: cleanArgs.repairSummary,
        markCompleted: cleanArgs.markCompleted,
      });
      break;
    }
    case 'assign_incident_team':
      result = await assignGroundTeamToIncident({
        requester,
        incidentId: cleanArgs.incidentId,
        groundTeamId: cleanArgs.groundTeamId,
        priority: cleanArgs.priority,
        note: cleanArgs.note,
      });
      break;
    case 'update_incident_status':
      result = await updateIncidentStatus({
        requester,
        incidentId: cleanArgs.incidentId,
        nextStatus: cleanArgs.status,
        note: cleanArgs.note,
        duplicateOfId: cleanArgs.duplicateOfId,
      });
      break;
    case 'getAvailableTankers':
      result = await checkTankerAvailability({ requester, filters: cleanArgs });
      break;
    case 'createTankerBooking':
    case 'create_tanker_booking':
      result = await createBooking({ requester, payload: cleanArgs });
      break;
    case 'get_booking_status':
      result = cleanArgs.bookingId
        ? await getBookingById({ requester, bookingId: cleanArgs.bookingId })
        : await listBookings({ requester, filters: {} });
      break;
    case 'cancel_booking':
      result = await cancelBooking({
        requester,
        bookingId: cleanArgs.bookingId,
        reason: cleanArgs.reason,
      });
      break;
    case 'getMyNotifications':
    case 'get_notifications':
      result = await getUserNotifications({
        userId: requester.id,
        filters: { isRead: cleanArgs.isRead, limit: cleanArgs.limit, page: 1 },
      });
      break;
    case 'get_latest_sensor_readings':
      result = await getLiveLatestSensorReadings({ requester, filters: cleanArgs });
      break;
    case 'get_active_sensor_alerts':
      result = await getLiveActiveAlerts({ requester, filters: cleanArgs });
      break;
    case 'getWaterDashboardSummary':
    case 'get_dashboard_statistics':
      if (requester.role === ROLES.ADMIN) {
        result = await getAdminOverview({ filters: {} });
      } else if (requester.role === ROLES.LOCALITY_HEAD) {
        result = await getLocalityOverview({ requester, filters: {} });
      } else if (requester.role === ROLES.GROUND_TEAM) {
        result = await getGroundTeamOverview({ requester });
      } else {
        result = await getCitizenOverview({ requester });
      }
      break;
    case 'getWaterQualityReadings':
    case 'getWaterLevelReadings':
    case 'get_locality_water_data':
      if (requester.role === ROLES.CITIZEN) {
        result = await getCitizenLocalityWater({ requester, filters: cleanArgs });
      } else if (requester.role === ROLES.LOCALITY_HEAD) {
        result = await getLocalityWater({ requester, filters: cleanArgs });
      } else if (requester.role === ROLES.ADMIN) {
        result = await getAdminWater({ filters: cleanArgs });
      } else {
        result = await getLiveLatestSensorReadings({ requester, filters: cleanArgs });
      }
      break;
    case 'get_ai_incident_summary':
      result = await getIncidentAnalyses({ requester, incidentId: cleanArgs.incidentId });
      break;
    default:
      throw ApiError.badRequest(`Unsupported tool: ${toolName}`);
  }

  if (activeConversation) {
    const toolMsgId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.VOICE_MESSAGES);
    await prisma.voiceMessage.create({
      data: {
        id: toolMsgId,
        conversationId: activeConversation.id,
        sender: 'TOOL',
        inputMode: 'VOICE',
        transcript: `Executed ${toolName}`,
        toolName,
        toolStatus: 'SUCCESS',
      },
    });
  }

  return {
    toolName,
    executed: true,
    result,
  };
};
