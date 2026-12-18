import { ROLES } from '../../constants/roles.js';

/**
 * Role-specific tool allowlist (derived strictly from server-side JWT role, never AI prompt text).
 * Includes both unified Gemini Live CamelCase tools and preserved AQUANEX snake_case tools.
 */
export const VOICE_TOOLS_BY_ROLE = Object.freeze({
  [ROLES.CITIZEN]: [
    'getWaterDashboardSummary',
    'getNearbyWaterIncidents',
    'getIncidentDetails',
    'createWaterLeakageReport',
    'getWaterQualityReadings',
    'getWaterLevelReadings',
    'getAvailableTankers',
    'createTankerBooking',
    'getMyNotifications',
    'getIncidentStatus',
    'report_incident',
    'get_my_incidents',
    'get_incident_status',
    'get_nearby_incidents',
    'create_tanker_booking',
    'get_booking_status',
    'cancel_booking',
    'get_notifications',
    'get_locality_water_data',
    'get_dashboard_statistics',
  ],
  [ROLES.GROUND_TEAM]: [
    'getWaterDashboardSummary',
    'getIncidentDetails',
    'getWaterQualityReadings',
    'getWaterLevelReadings',
    'getMyNotifications',
    'getIncidentStatus',
    'get_assigned_tasks',
    'get_incident_status',
    'update_task_status',
    'submit_inspection',
    'update_incident_status',
    'get_booking_status',
    'get_notifications',
    'get_dashboard_statistics',
  ],
  [ROLES.LOCALITY_HEAD]: [
    'getWaterDashboardSummary',
    'getNearbyWaterIncidents',
    'getIncidentDetails',
    'getWaterQualityReadings',
    'getWaterLevelReadings',
    'getAvailableTankers',
    'getMyNotifications',
    'getIncidentStatus',
    'get_my_incidents',
    'get_incident_status',
    'get_nearby_incidents',
    'assign_incident_team',
    'update_incident_status',
    'get_assigned_tasks',
    'get_booking_status',
    'cancel_booking',
    'get_notifications',
    'get_latest_sensor_readings',
    'get_active_sensor_alerts',
    'get_dashboard_statistics',
    'get_locality_water_data',
    'get_ai_incident_summary',
  ],
  [ROLES.ADMIN]: [
    'getWaterDashboardSummary',
    'getNearbyWaterIncidents',
    'getIncidentDetails',
    'createWaterLeakageReport',
    'getWaterQualityReadings',
    'getWaterLevelReadings',
    'getAvailableTankers',
    'createTankerBooking',
    'getMyNotifications',
    'getIncidentStatus',
    'report_incident',
    'get_my_incidents',
    'get_incident_status',
    'get_nearby_incidents',
    'get_assigned_tasks',
    'assign_incident_team',
    'update_incident_status',
    'create_tanker_booking',
    'get_booking_status',
    'cancel_booking',
    'get_notifications',
    'get_latest_sensor_readings',
    'get_active_sensor_alerts',
    'get_dashboard_statistics',
    'get_locality_water_data',
    'get_ai_incident_summary',
  ],
});

const REPORT_INCIDENT_PARAMS = {
  type: 'object',
  properties: {
    category: {
      type: 'string',
      enum: [
        'PIPE_LEAK',
        'DAMAGED_PIPELINE',
        'WATER_CONTAMINATION',
        'LOW_PRESSURE',
        'NO_WATER_SUPPLY',
        'OVERFLOW',
        'SEWAGE_MIXING',
        'OTHER',
      ],
    },
    description: { type: 'string' },
    address: { type: 'string' },
    latitude: { type: 'number' },
    longitude: { type: 'number' },
    locationSource: { type: 'string', enum: ['GPS', 'MANUAL'] },
  },
  required: ['category', 'description', 'address', 'latitude', 'longitude'],
};

const CREATE_TANKER_BOOKING_PARAMS = {
  type: 'object',
  properties: {
    tankerType: { type: 'string', enum: ['POTABLE', 'NON_POTABLE', 'EMERGENCY', 'INDUSTRIAL'] },
    quantity: { type: 'number' },
    deliveryAddress: { type: 'string' },
    requestedDate: { type: 'string' },
    requestedTime: { type: 'string' },
    reason: { type: 'string' },
  },
  required: ['quantity', 'deliveryAddress', 'requestedDate', 'requestedTime', 'reason'],
};

/**
 * Tool schemas exposed to voice sessions (strictly filtered by authenticated user role).
 */
const TOOL_DEFINITIONS = Object.freeze({
  getWaterDashboardSummary: {
    type: 'function',
    name: 'getWaterDashboardSummary',
    description: 'Retrieve live dashboard summary statistics tailored to the signed-in user role.',
    parameters: { type: 'object', properties: {} },
  },
  getNearbyWaterIncidents: {
    type: 'function',
    name: 'getNearbyWaterIncidents',
    description: 'Retrieve nearby sanitized water incidents around coordinates within radiusKm.',
    parameters: {
      type: 'object',
      properties: {
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        radiusKm: { type: 'number' },
      },
      required: ['latitude', 'longitude'],
    },
  },
  getIncidentDetails: {
    type: 'function',
    name: 'getIncidentDetails',
    description: 'Retrieve full authorized details and timeline history for a specific incident ID.',
    parameters: {
      type: 'object',
      properties: { incidentId: { type: 'integer' } },
      required: ['incidentId'],
    },
  },
  createWaterLeakageReport: {
    type: 'function',
    name: 'createWaterLeakageReport',
    description:
      'Submit a citizen water leakage or damaged pipeline incident ONLY after gathering category, description, address, latitude, longitude, and obtaining explicit user confirmation.',
    parameters: REPORT_INCIDENT_PARAMS,
  },
  getWaterQualityReadings: {
    type: 'function',
    name: 'getWaterQualityReadings',
    description: 'Retrieve live pH, turbidity, TDS, chlorine, and pressure water-quality telemetry indicators permitted for the user.',
    parameters: {
      type: 'object',
      properties: { localityId: { type: 'integer' } },
    },
  },
  getWaterLevelReadings: {
    type: 'function',
    name: 'getWaterLevelReadings',
    description: 'Retrieve permitted locality water-level and flow-rate telemetry readings.',
    parameters: {
      type: 'object',
      properties: { localityId: { type: 'integer' } },
    },
  },
  getAvailableTankers: {
    type: 'function',
    name: 'getAvailableTankers',
    description: 'Check real available water tankers, capacities, and types for the user locality or platform.',
    parameters: {
      type: 'object',
      properties: {
        localityId: { type: 'integer' },
        tankerType: { type: 'string', enum: ['POTABLE', 'NON_POTABLE', 'EMERGENCY', 'INDUSTRIAL'] },
      },
    },
  },
  createTankerBooking: {
    type: 'function',
    name: 'createTankerBooking',
    description:
      'Submit a water tanker booking request ONLY after confirming quantity (litres), deliveryAddress, requestedDate (YYYY-MM-DD), requestedTime (HH:MM), reason, and receiving explicit user confirmation.',
    parameters: CREATE_TANKER_BOOKING_PARAMS,
  },
  getMyNotifications: {
    type: 'function',
    name: 'getMyNotifications',
    description: 'Fetch recent alerts and notifications for the authenticated user.',
    parameters: {
      type: 'object',
      properties: { isRead: { type: 'boolean' }, limit: { type: 'integer' } },
    },
  },
  getIncidentStatus: {
    type: 'function',
    name: 'getIncidentStatus',
    description: 'Check current workflow status and history for an incident ID.',
    parameters: {
      type: 'object',
      properties: { incidentId: { type: 'integer' } },
      required: ['incidentId'],
    },
  },
  report_incident: {
    type: 'function',
    name: 'report_incident',
    description:
      'Submit a citizen water leakage, damaged pipeline, or contamination incident after collecting category, description, address, latitude, longitude, and obtaining explicit user confirmation.',
    parameters: REPORT_INCIDENT_PARAMS,
  },
  get_my_incidents: {
    type: 'function',
    name: 'get_my_incidents',
    description: 'Retrieve incidents visible to the signed-in user according to their role and locality.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        unresolvedOnly: { type: 'boolean' },
      },
    },
  },
  get_incident_status: {
    type: 'function',
    name: 'get_incident_status',
    description: 'Check current status and status history for a specific incident ID.',
    parameters: {
      type: 'object',
      properties: { incidentId: { type: 'integer' } },
      required: ['incidentId'],
    },
  },
  get_nearby_incidents: {
    type: 'function',
    name: 'get_nearby_incidents',
    description: 'Retrieve sanitized nearby public incidents around coordinates within radiusKm.',
    parameters: {
      type: 'object',
      properties: {
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        radiusKm: { type: 'number' },
      },
      required: ['latitude', 'longitude'],
    },
  },
  get_assigned_tasks: {
    type: 'function',
    name: 'get_assigned_tasks',
    description: 'Retrieve field assignments scoped to the authenticated Ground Team, Locality Head, or Admin.',
    parameters: {
      type: 'object',
      properties: { taskStatus: { type: 'string' } },
    },
  },
  update_task_status: {
    type: 'function',
    name: 'update_task_status',
    description: 'Update an assigned Ground Team task status after explicit confirmation.',
    parameters: {
      type: 'object',
      properties: {
        assignmentId: { type: 'integer' },
        taskStatus: {
          type: 'string',
          enum: ['ACCEPTED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED', 'CANCELLED'],
        },
        note: { type: 'string' },
      },
      required: ['assignmentId', 'taskStatus'],
    },
  },
  submit_inspection: {
    type: 'function',
    name: 'submit_inspection',
    description: 'Submit field inspection notes and repair summary for an assignment after confirmation.',
    parameters: {
      type: 'object',
      properties: {
        assignmentId: { type: 'integer' },
        inspectionNotes: { type: 'string' },
        repairSummary: { type: 'string' },
        markCompleted: { type: 'boolean' },
      },
      required: ['assignmentId', 'inspectionNotes'],
    },
  },
  assign_incident_team: {
    type: 'function',
    name: 'assign_incident_team',
    description: 'Assign an eligible locality Ground Team member to an incident after confirmation.',
    parameters: {
      type: 'object',
      properties: {
        incidentId: { type: 'integer' },
        groundTeamId: { type: 'integer' },
        priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
        note: { type: 'string' },
      },
      required: ['incidentId', 'groundTeamId'],
    },
  },
  update_incident_status: {
    type: 'function',
    name: 'update_incident_status',
    description: 'Update incident workflow status after explicit confirmation.',
    parameters: {
      type: 'object',
      properties: {
        incidentId: { type: 'integer' },
        status: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['incidentId', 'status'],
    },
  },
  create_tanker_booking: {
    type: 'function',
    name: 'create_tanker_booking',
    description: 'Submit a citizen water tanker booking request after explicit confirmation.',
    parameters: CREATE_TANKER_BOOKING_PARAMS,
  },
  get_booking_status: {
    type: 'function',
    name: 'get_booking_status',
    description: 'Check water tanker bookings or a specific booking ID.',
    parameters: {
      type: 'object',
      properties: { bookingId: { type: 'integer' } },
    },
  },
  cancel_booking: {
    type: 'function',
    name: 'cancel_booking',
    description: 'Cancel an eligible water tanker booking after explicit confirmation.',
    parameters: {
      type: 'object',
      properties: {
        bookingId: { type: 'integer' },
        reason: { type: 'string' },
      },
      required: ['bookingId', 'reason'],
    },
  },
  get_notifications: {
    type: 'function',
    name: 'get_notifications',
    description: 'Fetch recent notifications for the authenticated user.',
    parameters: {
      type: 'object',
      properties: { isRead: { type: 'boolean' }, limit: { type: 'integer' } },
    },
  },
  get_latest_sensor_readings: {
    type: 'function',
    name: 'get_latest_sensor_readings',
    description: 'Retrieve live latest sensor readings and device health (Admin or scoped Locality Head).',
    parameters: {
      type: 'object',
      properties: { localityId: { type: 'integer' } },
    },
  },
  get_active_sensor_alerts: {
    type: 'function',
    name: 'get_active_sensor_alerts',
    description: 'Retrieve active WARNING and CRITICAL sensor alerts.',
    parameters: {
      type: 'object',
      properties: { severity: { type: 'string', enum: ['WARNING', 'CRITICAL'] } },
    },
  },
  get_dashboard_statistics: {
    type: 'function',
    name: 'get_dashboard_statistics',
    description: 'Retrieve dashboard analytics overview tailored to the authenticated user role.',
    parameters: { type: 'object', properties: {} },
  },
  get_locality_water_data: {
    type: 'function',
    name: 'get_locality_water_data',
    description: 'Retrieve available water-level, flow, and water-quality monitoring indicators.',
    parameters: { type: 'object', properties: {} },
  },
  get_ai_incident_summary: {
    type: 'function',
    name: 'get_ai_incident_summary',
    description: 'Retrieve AI risk analysis summaries for an incident.',
    parameters: {
      type: 'object',
      properties: { incidentId: { type: 'integer' } },
      required: ['incidentId'],
    },
  },
});

const toGeminiSchema = (schema) => {
  if (!schema || typeof schema !== 'object') {
    return schema;
  }
  const typeMap = {
    object: 'OBJECT',
    string: 'STRING',
    number: 'NUMBER',
    integer: 'INTEGER',
    boolean: 'BOOLEAN',
    array: 'ARRAY',
  };
  const out = { ...schema };
  if (out.type) {
    out.type = typeMap[String(out.type).toLowerCase()] || String(out.type).toUpperCase();
  }
  if (out.properties) {
    const nextProps = {};
    for (const [k, v] of Object.entries(out.properties)) {
      nextProps[k] = toGeminiSchema(v);
    }
    out.properties = nextProps;
  }
  return out;
};

export const getToolDefinitionsForRole = (role) => {
  const allowed = VOICE_TOOLS_BY_ROLE[role] || [];
  return allowed.map((name) => TOOL_DEFINITIONS[name]).filter(Boolean);
};

/**
 * Generates Gemini Live `functionDeclarations` filtered strictly to the user's allowed role tools.
 */
export const getGeminiToolDeclarationsForRole = (role) => {
  // Expose canonical unified tools first + role operational tools without redundant duplicates
  const preferredOrder = [
    'getWaterDashboardSummary',
    'getNearbyWaterIncidents',
    'getIncidentDetails',
    'createWaterLeakageReport',
    'getWaterQualityReadings',
    'getWaterLevelReadings',
    'getAvailableTankers',
    'createTankerBooking',
    'getMyNotifications',
    'getIncidentStatus',
    'get_assigned_tasks',
    'update_task_status',
    'submit_inspection',
    'assign_incident_team',
    'update_incident_status',
    'get_booking_status',
    'cancel_booking',
    'get_active_sensor_alerts',
    'get_ai_incident_summary',
  ];
  const allowed = new Set(VOICE_TOOLS_BY_ROLE[role] || []);
  return preferredOrder
    .filter((name) => allowed.has(name) && TOOL_DEFINITIONS[name])
    .map((name) => {
      const def = TOOL_DEFINITIONS[name];
      return {
        name: def.name,
        description: def.description,
        parameters: toGeminiSchema(def.parameters),
      };
    });
};

const ROLE_BEHAVIOR_DIRECTIVES = {
  [ROLES.CITIZEN]:
    'Focus on helping this Citizen report water leaks or pipe damage (gathering address/coordinates and confirming before submit), track complaint status, inspect nearby public water issues, check locality water quality/level telemetry, check available tankers, and book water tankers after explicit confirmation.',
  [ROLES.GROUND_TEAM]:
    'Focus strictly on this Ground Team officer’s assigned tasks, field work priorities, incident details, and updating repair/inspection progress. Never claim access to unassigned localities or admin controls.',
  [ROLES.LOCALITY_HEAD]:
    'Focus on incidents in the Locality Head’s assigned zone, team assignments, tanker requests, monitoring water quality/level sensors, and verifying field repairs.',
  [ROLES.ADMIN]:
    'Focus on platform-wide water KPIs, multi-locality comparisons, sensor health and active alerts, tanker logistics, and AI risk review oversight.',
};

/**
 * Builds role-aware, multilingual (English / Hindi / Hinglish) system instructions for AQUANEX AI.
 */
export const buildVoiceAssistantPrompt = ({ user, language = 'en' }) => {
  const localityLabel = user.locality?.name || 'your registered area';
  const roleDirective = ROLE_BEHAVIOR_DIRECTIVES[user.role] || ROLE_BEHAVIOR_DIRECTIVES[ROLES.CITIZEN];
  const languageDirective =
    language === 'hi'
      ? 'Start in natural, polite Hindi (or Hinglish if easier to follow). Seamlessly match English, Hindi, or Hinglish if the user switches mid-conversation.'
      : language === 'hinglish'
        ? 'Respond naturally in friendly urban Hinglish (clear conversational Hindi-English mix). Automatically adapt if the user speaks pure English or pure Hindi.'
        : 'Respond naturally in concise conversational English, and seamlessly understand and reply in Hindi or Hinglish whenever the user speaks in Hindi or Hinglish.';

  return [
    'You are AQUANEX AI, an intelligent water infrastructure assistant. You help citizens, ground teams, locality heads, and administrators understand and manage water-related issues.',
    `Authenticated session context: name="${user.name}", role="${user.role}", locality="${localityLabel}".`,
    roleDirective,
    languageDirective,
    'CONVERSATION & ACCURACY RULES:',
    '1. Speak warmly, concisely, and naturally—avoid robotic phrasing or repeating points already stated in the conversation.',
    '2. Ask clarifying follow-up questions if required details (like address, coordinates, quantity, or incident ID) are missing. Never fabricate IDs, sensor readings, coordinates, or bookings.',
    '3. BEFORE executing any consequential action (submitting a leakage/pipe complaint, booking or cancelling a tanker, updating task/incident status, assigning teams, or submitting inspections), clearly summarize the parameters and wait for explicit confirmation from the user.',
    '4. Never declare water officially safe to drink or confirm contamination solely from raw sensor values; advise physical lab/field verification.',
    '5. Always call authorized AQUANEX tools when asked for live data rather than guessing.',
  ].join('\n');
};
