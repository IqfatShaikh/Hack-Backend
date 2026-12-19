import { prisma } from '../config/database.js';
import {
  ASSIGNMENT_STATUS,
  INCIDENT_STATUS,
  UNRESOLVED_INCIDENT_STATUSES,
} from '../constants/incidents.js';
import {
  ALERT_STATUS,
  SENSOR_DEVICE_STATUS,
  SENSOR_HEALTH_STATE,
} from '../constants/iot.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { BOOKING_STATUS } from '../constants/tankers.js';
import { ApiError } from '../utils/ApiError.js';
import {
  resolveAuthorizedLocalityIds,
  resolveTimeWindows,
} from './analytics.helpers.js';
import {
  getIncidentAnalytics,
  getIncidentPeriodComparison,
} from './incidentAnalytics.service.js';
import { computeSensorHealthState } from './sensor.service.js';
import {
  getSensorAndWaterAnalytics,
  getSensorPeriodComparison,
} from './sensorAnalytics.service.js';
import {
  getTankerAnalytics,
  getTankerPeriodComparison,
} from './tankerAnalytics.service.js';

const withTimestamp = (payload) => ({
  ...payload,
  lastUpdatedAt: new Date().toISOString(),
});

// ============================================================================
// ADMIN DASHBOARD
// ============================================================================

export const getAdminOverview = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });

  const [
    userRoleGroups,
    localityCount,
    incidentData,
    tankerData,
    sensorData,
  ] = await Promise.all([
    prisma.user.groupBy({
      by: ['role'],
      _count: { _all: true },
    }),
    prisma.locality.count(),
    getIncidentAnalytics({ localityIds, filters, requesterRole: ROLES.ADMIN }),
    getTankerAnalytics({ localityIds, filters }),
    getSensorAndWaterAnalytics({ localityIds, filters }),
  ]);

  const usersByRole = {
    ADMIN: 0,
    LOCALITY_HEAD: 0,
    GROUND_TEAM: 0,
    CITIZEN: 0,
  };
  let totalUsers = 0;
  for (const row of userRoleGroups) {
    usersByRole[row.role] = row._count._all;
    totalUsers += row._count._all;
  }

  return withTimestamp({
    summary: {
      users: {
        totalUsers,
        totalCitizens: usersByRole.CITIZEN,
        totalLocalityHeads: usersByRole.LOCALITY_HEAD,
        totalGroundTeam: usersByRole.GROUND_TEAM,
        totalAdmins: usersByRole.ADMIN,
      },
      totalLocalities: localityCount,
      incidents: incidentData.summary,
      tankers: {
        ...tankerData.resources,
        ...tankerData.bookings,
      },
      sensors: sensorData.sensors,
      readings: sensorData.readings.sourceBreakdown,
      alerts: {
        totalAlerts: sensorData.alerts.totalAlerts,
        activeAlerts: sensorData.alerts.activeAlerts,
        acknowledgedAlerts: sensorData.alerts.acknowledgedAlerts,
        warningAlerts: sensorData.alerts.warningAlerts,
        criticalAlerts: sensorData.alerts.criticalAlerts,
        resolvedAlerts: sensorData.alerts.resolvedAlerts,
      },
    },
    waterOverview: sensorData.waterMonitoring,
  });
};

export const getAdminIncidents = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });
  const data = await getIncidentAnalytics({
    localityIds,
    filters,
    requesterRole: ROLES.ADMIN,
  });
  return withTimestamp(data);
};

export const getAdminTankers = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });
  const data = await getTankerAnalytics({ localityIds, filters });
  return withTimestamp(data);
};

export const getAdminSensors = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });
  const data = await getSensorAndWaterAnalytics({ localityIds, filters });
  return withTimestamp({
    sensors: data.sensors,
    readings: data.readings,
    alerts: data.alerts,
  });
};

export const getAdminWater = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });
  const data = await getSensorAndWaterAnalytics({ localityIds, filters });
  return withTimestamp({
    sourceFilter: data.readings.sourceFilter,
    sourceBreakdown: data.readings.sourceBreakdown,
    waterMonitoring: data.waterMonitoring,
    trends: data.readings.trends,
    recentAbnormalAlerts: data.alerts.recentAbnormalAlerts,
  });
};

export const getAdminLocalityComparison = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });
  const localityWhere = localityIds ? { id: { in: localityIds } } : undefined;

  const [
    localities,
    incidentGroups,
    bookingGroups,
    sensors,
    activeAlertGroups,
    readingSummaryRows,
  ] = await Promise.all([
    prisma.locality.findMany({
      where: localityWhere,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.incident.groupBy({
      by: ['localityId', 'status'],
      where: localityIds ? { localityId: { in: localityIds } } : undefined,
      _count: { _all: true },
    }),
    prisma.tankerBooking.groupBy({
      by: ['localityId', 'status'],
      where: localityIds ? { localityId: { in: localityIds } } : undefined,
      _count: { _all: true },
    }),
    prisma.sensorDevice.findMany({
      where: localityIds ? { localityId: { in: localityIds } } : undefined,
      select: {
        id: true,
        localityId: true,
        deviceStatus: true,
        isActive: true,
        lastSeenAt: true,
      },
    }),
    prisma.sensorAlert.groupBy({
      by: ['localityId'],
      where: {
        ...(localityIds ? { localityId: { in: localityIds } } : {}),
        status: { in: [ALERT_STATUS.ACTIVE, ALERT_STATUS.ACKNOWLEDGED] },
      },
      _count: { _all: true },
    }),
    prisma.sensorReading.findMany({
      where: localityIds
        ? { device: { localityId: { in: localityIds } } }
        : undefined,
      select: {
        parameter: true,
        unit: true,
        source: true,
        value: true,
        device: { select: { localityId: true } },
      },
    }),
  ]);

  const readingGroupMap = new Map();
  for (const r of readingSummaryRows) {
    const locId = r.device?.localityId;
    if (!locId) continue;
    const key = `${locId}|${r.parameter}|${r.unit}|${r.source}`;
    let grp = readingGroupMap.get(key);
    if (!grp) {
      grp = {
        localityId: locId,
        parameter: r.parameter,
        unit: r.unit,
        source: r.source,
        count: 0,
        sum: 0,
      };
      readingGroupMap.set(key, grp);
    }
    grp.count += 1;
    grp.sum += Number(r.value);
  }
  const aggregatedReadingSummaries = Array.from(readingGroupMap.values()).map((g) => ({
    ...g,
    avgValue: g.count > 0 ? g.sum / g.count : null,
  }));

  const byLocalityMap = new Map();
  for (const loc of localities) {
    byLocalityMap.set(loc.id, {
      localityId: loc.id,
      localityName: loc.name,
      incidents: { total: 0, pending: 0, resolvedOrClosed: 0 },
      tankerBookings: { total: 0, delivered: 0 },
      sensors: { total: 0, online: 0, offline: 0 },
      activeSensorAlerts: 0,
      readingSummaries: [],
    });
  }

  for (const row of incidentGroups) {
    const entry = byLocalityMap.get(row.localityId);
    if (!entry) {
      continue;
    }
    entry.incidents.total += row._count._all;
    if (UNRESOLVED_INCIDENT_STATUSES.includes(row.status)) {
      entry.incidents.pending += row._count._all;
    }
    if (
      row.status === INCIDENT_STATUS.RESOLVED ||
      row.status === INCIDENT_STATUS.CLOSED
    ) {
      entry.incidents.resolvedOrClosed += row._count._all;
    }
  }

  for (const row of bookingGroups) {
    const entry = byLocalityMap.get(row.localityId);
    if (!entry) {
      continue;
    }
    entry.tankerBookings.total += row._count._all;
    if (row.status === BOOKING_STATUS.DELIVERED) {
      entry.tankerBookings.delivered += row._count._all;
    }
  }

  for (const dev of sensors) {
    const entry = byLocalityMap.get(dev.localityId);
    if (!entry) {
      continue;
    }
    entry.sensors.total += 1;
    const state = computeSensorHealthState(dev);
    if (state === SENSOR_HEALTH_STATE.ONLINE) {
      entry.sensors.online += 1;
    } else if (state === SENSOR_HEALTH_STATE.OFFLINE) {
      entry.sensors.offline += 1;
    }
  }

  for (const row of activeAlertGroups) {
    const entry = byLocalityMap.get(row.localityId);
    if (entry) {
      entry.activeSensorAlerts = row._count._all;
    }
  }

  for (const row of aggregatedReadingSummaries) {
    const entry = byLocalityMap.get(Number(row.localityId));
    if (entry) {
      entry.readingSummaries.push({
        parameter: row.parameter,
        unit: row.unit,
        source: row.source,
        count: Number(row.count),
        averageValue: row.avgValue != null ? Number(Number(row.avgValue).toFixed(4)) : null,
      });
    }
  }

  return withTimestamp({
    methodologyNote:
      'Locality comparison presents factual operational counts and source/unit-separated sensor summaries without subjective water-quality rankings.',
    localities: Array.from(byLocalityMap.values()),
  });
};

export const getAdminTrends = async ({ filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester: { role: ROLES.ADMIN },
    requestedLocalityId: filters.localityId,
  });
  const windows = resolveTimeWindows({
    period: filters.period,
    startDate: filters.startDate,
    endDate: filters.endDate,
  });

  const [incidentComparison, tankerComparison, sensorComparison] = await Promise.all([
    getIncidentPeriodComparison({ localityIds, windows }),
    getTankerPeriodComparison({ localityIds, windows }),
    getSensorPeriodComparison({
      localityIds,
      windows,
      sourceFilter: filters.source,
    }),
  ]);

  return withTimestamp({
    period: windows.period,
    timezone: windows.timezone,
    windows: {
      current: {
        start: windows.current.start.toISOString(),
        end: windows.current.end.toISOString(),
      },
      previous: {
        start: windows.previous.start.toISOString(),
        end: windows.previous.end.toISOString(),
      },
    },
    comparisons: {
      incidents: incidentComparison,
      tankers: tankerComparison,
      sensors: sensorComparison,
    },
  });
};

// ============================================================================
// LOCALITY HEAD DASHBOARD
// ============================================================================

export const getLocalityOverview = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });

  const userWhere = {
    localityId: localityIds.length > 0 ? { in: localityIds } : -1,
    isActive: true,
  };

  const [userGroups, incidentData, tankerData, sensorData] = await Promise.all([
    prisma.user.groupBy({
      by: ['role'],
      where: userWhere,
      _count: { _all: true },
    }),
    getIncidentAnalytics({ localityIds, filters, requesterRole: requester.role }),
    getTankerAnalytics({ localityIds, filters }),
    getSensorAndWaterAnalytics({ localityIds, filters }),
  ]);

  const roleCounts = { CITIZEN: 0, GROUND_TEAM: 0 };
  for (const row of userGroups) {
    roleCounts[row.role] = row._count._all;
  }

  return withTimestamp({
    localityIds,
    summary: {
      totalCitizens: roleCounts.CITIZEN,
      totalGroundTeam: roleCounts.GROUND_TEAM,
      totalSensors: sensorData.sensors.totalSensors,
      onlineSensors: sensorData.sensors.onlineSensors,
      offlineSensors: sensorData.sensors.offlineSensors,
      activeIncidents: incidentData.summary.pendingIncidentCount,
      resolvedIncidents:
        incidentData.summary.resolved + incidentData.summary.closed,
      pendingVerificationIncidents: incidentData.summary.pendingVerificationCount,
      pendingTankerBookings: tankerData.bookings.pendingBookings,
      deliveredTankerBookings: tankerData.bookings.deliveredBookings,
      activeSensorAlerts:
        sensorData.alerts.activeAlerts + sensorData.alerts.acknowledgedAlerts,
    },
  });
};

export const getLocalityIncidents = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });
  const data = await getIncidentAnalytics({
    localityIds,
    filters,
    requesterRole: requester.role,
  });
  return withTimestamp({ localityIds, ...data });
};

export const getLocalityTankers = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });
  const data = await getTankerAnalytics({ localityIds, filters });
  return withTimestamp({ localityIds, ...data });
};

export const getLocalitySensors = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });
  const data = await getSensorAndWaterAnalytics({ localityIds, filters });
  return withTimestamp({
    localityIds,
    sensors: data.sensors,
    readings: data.readings,
    alerts: data.alerts,
  });
};

export const getLocalityWater = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });
  const data = await getSensorAndWaterAnalytics({ localityIds, filters });
  return withTimestamp({
    localityIds,
    sourceFilter: data.readings.sourceFilter,
    sourceBreakdown: data.readings.sourceBreakdown,
    waterMonitoring: data.waterMonitoring,
    trends: data.readings.trends,
    alerts: data.alerts.recentAbnormalAlerts,
  });
};

export const getLocalityTrends = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });
  const windows = resolveTimeWindows({
    period: filters.period,
    startDate: filters.startDate,
    endDate: filters.endDate,
  });

  const [incidentComparison, tankerComparison, sensorComparison] = await Promise.all([
    getIncidentPeriodComparison({ localityIds, windows }),
    getTankerPeriodComparison({ localityIds, windows }),
    getSensorPeriodComparison({
      localityIds,
      windows,
      sourceFilter: filters.source,
    }),
  ]);

  return withTimestamp({
    localityIds,
    period: windows.period,
    timezone: windows.timezone,
    windows: {
      current: {
        start: windows.current.start.toISOString(),
        end: windows.current.end.toISOString(),
      },
      previous: {
        start: windows.previous.start.toISOString(),
        end: windows.previous.end.toISOString(),
      },
    },
    comparisons: {
      incidents: incidentComparison,
      tankers: tankerComparison,
      sensors: sensorComparison,
    },
  });
};

// ============================================================================
// GROUND TEAM DASHBOARD
// ============================================================================

export const getGroundTeamOverview = async ({ requester }) => {
  const [assignmentGroups, incidentGroups, deliveryGroups] = await Promise.all([
    prisma.assignment.groupBy({
      by: ['taskStatus'],
      where: { groundTeamId: requester.id },
      _count: { _all: true },
    }),
    prisma.incident.groupBy({
      by: ['status'],
      where: {
        assignments: { some: { groundTeamId: requester.id } },
      },
      _count: { _all: true },
    }),
    prisma.tankerBooking.groupBy({
      by: ['status'],
      where: { assignedGroundTeamId: requester.id },
      _count: { _all: true },
    }),
  ]);

  const tasks = {
    ASSIGNED: 0,
    ACCEPTED: 0,
    EN_ROUTE: 0,
    ON_SITE: 0,
    COMPLETED: 0,
    CANCELLED: 0,
  };
  let totalTasks = 0;
  for (const row of assignmentGroups) {
    tasks[row.taskStatus] = row._count._all;
    totalTasks += row._count._all;
  }

  const incidentWork = {
    assigned: 0,
    inProgress: 0,
    awaitingVerification: 0,
    resolved: 0,
  };
  for (const row of incidentGroups) {
    if (row.status === INCIDENT_STATUS.ASSIGNED) {
      incidentWork.assigned += row._count._all;
    } else if (row.status === INCIDENT_STATUS.IN_PROGRESS) {
      incidentWork.inProgress += row._count._all;
    } else if (row.status === INCIDENT_STATUS.AWAITING_VERIFICATION) {
      incidentWork.awaitingVerification += row._count._all;
    } else if (
      row.status === INCIDENT_STATUS.RESOLVED ||
      row.status === INCIDENT_STATUS.CLOSED
    ) {
      incidentWork.resolved += row._count._all;
    }
  }

  const deliveries = {
    totalAssigned: 0,
    pending: 0,
    dispatched: 0,
    completed: 0,
  };
  for (const row of deliveryGroups) {
    deliveries.totalAssigned += row._count._all;
    if (row.status === BOOKING_STATUS.APPROVED) {
      deliveries.pending += row._count._all;
    } else if (row.status === BOOKING_STATUS.DISPATCHED) {
      deliveries.dispatched += row._count._all;
    } else if (row.status === BOOKING_STATUS.DELIVERED) {
      deliveries.completed += row._count._all;
    }
  }

  return withTimestamp({
    summary: {
      assignments: {
        totalTasks,
        pendingTasks: tasks.ASSIGNED,
        acceptedTasks: tasks.ACCEPTED,
        inProgressTasks: tasks.EN_ROUTE + tasks.ON_SITE,
        completedTasks: tasks.COMPLETED,
        cancelledTasks: tasks.CANCELLED,
        overdueTasks: {
          available: false,
          reason: 'Assignment schema does not store a dueDate column.',
        },
      },
      incidents: incidentWork,
      tankerDeliveries: deliveries,
    },
  });
};

export const getGroundTeamAssignments = async ({ requester, filters = {} }) => {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const where = { groundTeamId: requester.id };
  const [assignments, total] = await Promise.all([
    prisma.assignment.findMany({
      where,
      select: {
        id: true,
        taskStatus: true,
        assignedAt: true,
        inspectedAt: true,
        completedAt: true,
        incident: {
          select: {
            id: true,
            category: true,
            priority: true,
            status: true,
            address: true,
            latitude: true,
            longitude: true,
            locality: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.assignment.count({ where }),
  ]);

  return withTimestamp({
    assignments,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  });
};

export const getGroundTeamPerformance = async ({ requester }) => {
  const [completedAssignmentsList, completedDeliveries, pendingWorkload] = await Promise.all([
    prisma.assignment.findMany({
      where: {
        groundTeamId: requester.id,
        taskStatus: 'COMPLETED',
        completedAt: { not: null },
      },
      select: {
        assignedAt: true,
        completedAt: true,
      },
    }),
    prisma.tankerBooking.count({
      where: {
        assignedGroundTeamId: requester.id,
        status: BOOKING_STATUS.DELIVERED,
      },
    }),
    prisma.assignment.count({
      where: {
        groundTeamId: requester.id,
        taskStatus: {
          in: [
            ASSIGNMENT_STATUS.ASSIGNED,
            ASSIGNMENT_STATUS.ACCEPTED,
            ASSIGNMENT_STATUS.EN_ROUTE,
            ASSIGNMENT_STATUS.ON_SITE,
          ],
        },
      },
    }),
  ]);

  const completedCount = completedAssignmentsList.length;
  const avgSeconds =
    completedCount > 0
      ? completedAssignmentsList.reduce(
          (sum, item) =>
            sum +
            Math.trunc(
              (new Date(item.completedAt).getTime() -
                new Date(item.assignedAt).getTime()) /
                1000
            ),
          0
        ) / completedCount
      : null;

  return withTimestamp({
    performance: {
      completedAssignments: completedCount,
      averageCompletionSeconds: avgSeconds != null ? Number(avgSeconds.toFixed(2)) : null,
      averageCompletionHours:
        avgSeconds != null ? Number((avgSeconds / 3600).toFixed(2)) : null,
      completedTankerDeliveries: completedDeliveries,
      pendingWorkload,
      slaCompliance: {
        available: false,
        reason: 'No SLA due-date column is stored on assignments.',
      },
      methodology:
        'Calculated strictly for the authenticated Ground Team member from assigned_at to completed_at; no cross-member rankings are generated.',
    },
  });
};

export const getGroundTeamDeliveries = async ({ requester, filters = {} }) => {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const where = { assignedGroundTeamId: requester.id };
  const [deliveries, total] = await Promise.all([
    prisma.tankerBooking.findMany({
      where,
      select: {
        id: true,
        deliveryAddress: true,
        latitude: true,
        longitude: true,
        requestedDate: true,
        requestedTime: true,
        quantity: true,
        status: true,
        locality: { select: { id: true, name: true } },
        allocatedTanker: { select: { id: true, tankerName: true, tankerType: true, capacity: true } },
        citizen: { select: { id: true, name: true, phone: true } },
      },
      orderBy: [{ requestedDate: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.tankerBooking.count({ where }),
  ]);

  return withTimestamp({
    deliveries,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  });
};

// ============================================================================
// CITIZEN DASHBOARD
// ============================================================================

export const getCitizenOverview = async ({ requester }) => {
  const [
    incidentGroups,
    bookingGroups,
    recentIncidents,
    recentBookings,
    recentNotifications,
    unreadNotificationCount,
  ] = await Promise.all([
    prisma.incident.groupBy({
      by: ['status'],
      where: { reporterId: requester.id },
      _count: { _all: true },
    }),
    prisma.tankerBooking.groupBy({
      by: ['status'],
      where: { citizenId: requester.id },
      _count: { _all: true },
    }),
    prisma.incident.findMany({
      where: { reporterId: requester.id },
      select: {
        id: true,
        category: true,
        priority: true,
        status: true,
        address: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
    }),
    prisma.tankerBooking.findMany({
      where: { citizenId: requester.id },
      select: {
        id: true,
        quantity: true,
        requestedDate: true,
        requestedTime: true,
        status: true,
        deliveryAddress: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
    }),
    prisma.notification.findMany({
      where: { recipientId: requester.id, archivedAt: null },
      select: {
        id: true,
        title: true,
        message: true,
        eventType: true,
        relatedRecordId: true,
        isRead: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
    }),
    prisma.notification.count({
      where: { recipientId: requester.id, archivedAt: null, isRead: false },
    }),
  ]);

  const incidents = { total: 0, pending: 0, inProgress: 0, resolved: 0 };
  for (const row of incidentGroups) {
    incidents.total += row._count._all;
    if (
      row.status === INCIDENT_STATUS.SUBMITTED ||
      row.status === INCIDENT_STATUS.UNDER_REVIEW
    ) {
      incidents.pending += row._count._all;
    } else if (
      row.status === INCIDENT_STATUS.ASSIGNED ||
      row.status === INCIDENT_STATUS.IN_PROGRESS ||
      row.status === INCIDENT_STATUS.AWAITING_VERIFICATION
    ) {
      incidents.inProgress += row._count._all;
    } else if (
      row.status === INCIDENT_STATUS.RESOLVED ||
      row.status === INCIDENT_STATUS.CLOSED
    ) {
      incidents.resolved += row._count._all;
    }
  }

  const bookings = { total: 0, pending: 0, delivered: 0 };
  for (const row of bookingGroups) {
    bookings.total += row._count._all;
    if (
      row.status === BOOKING_STATUS.PENDING ||
      row.status === BOOKING_STATUS.APPROVED ||
      row.status === BOOKING_STATUS.DISPATCHED
    ) {
      bookings.pending += row._count._all;
    } else if (row.status === BOOKING_STATUS.DELIVERED) {
      bookings.delivered += row._count._all;
    }
  }

  return withTimestamp({
    summary: {
      incidents,
      tankerBookings: bookings,
      unreadNotificationCount,
    },
    recentActivity: {
      incidents: recentIncidents,
      bookings: recentBookings,
      notifications: recentNotifications,
    },
  });
};

export const getCitizenIncidents = async ({ requester, filters = {} }) => {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const where = {
    reporterId: requester.id,
    ...(filters.status ? { status: filters.status } : {}),
  };

  const [incidents, total] = await Promise.all([
    prisma.incident.findMany({
      where,
      select: {
        id: true,
        category: true,
        priority: true,
        status: true,
        address: true,
        locality: { select: { id: true, name: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.incident.count({ where }),
  ]);

  return withTimestamp({
    incidents,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  });
};

export const getCitizenBookings = async ({ requester, filters = {} }) => {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const where = {
    citizenId: requester.id,
    ...(filters.status ? { status: filters.status } : {}),
  };

  const [bookings, total] = await Promise.all([
    prisma.tankerBooking.findMany({
      where,
      select: {
        id: true,
        quantity: true,
        deliveryAddress: true,
        requestedDate: true,
        requestedTime: true,
        status: true,
        locality: { select: { id: true, name: true } },
        allocatedTanker: { select: { tankerName: true, tankerType: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.tankerBooking.count({ where }),
  ]);

  return withTimestamp({
    bookings,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  });
};

/**
 * Exposes safe, non-credential public locality water summary strictly for the citizen's registered locality.
 */
export const getCitizenLocalityWater = async ({ requester, filters = {} }) => {
  if (
    filters.localityId &&
    requester.localityId &&
    filters.localityId !== requester.localityId
  ) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
  }
  if (filters.localityId && !requester.localityId) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
  }

  if (!requester.localityId) {
    return withTimestamp({
      locality: null,
      latestIndicators: [],
      activeAlertSummary: { activeAlertCount: 0 },
      notice: 'Your profile is not linked to a registered locality yet.',
    });
  }

  const [locality, candidateReadings, activeAlerts] = await Promise.all([
    prisma.locality.findUnique({
      where: { id: requester.localityId },
      select: { id: true, name: true, description: true },
    }),
    prisma.sensorReading.findMany({
      where: {
        device: {
          localityId: requester.localityId,
          isActive: true,
        },
      },
      select: {
        parameter: true,
        value: true,
        unit: true,
        source: true,
        recordedAt: true,
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
    }),
    prisma.sensorAlert.findMany({
      where: {
        localityId: requester.localityId,
        status: { in: [ALERT_STATUS.ACTIVE, ALERT_STATUS.ACKNOWLEDGED] },
      },
      select: {
        parameter: true,
        severity: true,
        lastDetectedAt: true,
      },
      orderBy: { lastDetectedAt: 'desc' },
      take: 10,
    }),
  ]);

  const seenIndicatorKeys = new Set();
  const latestReadings = [];
  for (const row of candidateReadings) {
    const key = `${row.parameter}|${row.unit}|${row.source}`;
    if (seenIndicatorKeys.has(key)) continue;
    seenIndicatorKeys.add(key);
    latestReadings.push(row);
    if (latestReadings.length >= 20) break;
  }

  const formattedIndicators = latestReadings.map((row) => ({
    parameter: row.parameter,
    value: Number(row.value),
    unit: row.unit,
    source: row.source,
    recordedAt: row.recordedAt,
  }));

  return withTimestamp({
    locality,
    latestIndicators: formattedIndicators,
    activeAlertSummary: {
      activeAlertCount: activeAlerts.length,
      advisories: activeAlerts,
    },
    notice:
      'Public summary excludes private device credentials, internal acknowledgements, and safety certification claims.',
  });
};
