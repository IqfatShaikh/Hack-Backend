import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import {
  buildSqlWhere,
  resolveAuthorizedLocalityIds,
  sqlLocalityClause,
} from './analytics.helpers.js';
import { computeSensorHealthState } from './sensor.service.js';

const buildReadingSourceClause = (sourceFilter) => {
  if (sourceFilter === 'ACTUAL') {
    return Prisma.sql`sr.source = 'ACTUAL'`;
  }
  if (sourceFilter === 'SIMULATED') {
    return Prisma.sql`sr.source IN ('SIMULATED', 'SIMULATOR')`;
  }
  return Prisma.empty;
};

/**
 * Retrieves latest reading per active sensor, separated cleanly by ACTUAL vs SIMULATED source.
 */
export const getLiveLatestSensorReadings = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });

  if (requester.role === ROLES.CITIZEN && (!localityIds || localityIds.length === 0)) {
    return {
      pollIntervalSeconds: 15,
      sourceFilter: filters.source || 'ALL',
      sensors: [],
      generatedAt: new Date().toISOString(),
    };
  }

  const deviceWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};

  const [sensors, latestRows] = await Promise.all([
    prisma.sensorDevice.findMany({
      where: deviceWhere,
      select: {
        id: true,
        assetId: true,
        deviceName: true,
        sensorType: true,
        deviceStatus: true,
        isActive: true,
        lastSeenAt: true,
        localityId: true,
        locality: { select: { id: true, name: true } },
      },
      orderBy: { assetId: 'asc' },
    }),
    prisma.$queryRaw`
      SELECT sr.device_id AS deviceId,
             sr.parameter,
             sr.value,
             sr.unit,
             sr.source,
             sr.recorded_at AS recordedAt,
             sr.received_at AS receivedAt
      FROM sensor_readings sr
      INNER JOIN sensor_devices sd ON sd.id = sr.device_id
      INNER JOIN (
        SELECT sr2.device_id, sr2.parameter, sr2.unit, sr2.source, MAX(sr2.recorded_at) AS maxRecordedAt
        FROM sensor_readings sr2
        INNER JOIN sensor_devices sd2 ON sd2.id = sr2.device_id
        ${buildSqlWhere([
          localityIds ? sqlLocalityClause(Prisma.sql`sd2.locality_id`, localityIds) : Prisma.empty,
          filters.source === 'ACTUAL'
            ? Prisma.sql`sr2.source = 'ACTUAL'`
            : filters.source === 'SIMULATED'
              ? Prisma.sql`sr2.source IN ('SIMULATED', 'SIMULATOR')`
              : Prisma.empty,
        ])}
        GROUP BY sr2.device_id, sr2.parameter, sr2.unit, sr2.source
      ) latest ON latest.device_id = sr.device_id
              AND latest.parameter = sr.parameter
              AND latest.unit = sr.unit
              AND latest.source = sr.source
              AND latest.maxRecordedAt = sr.recorded_at
      ${buildSqlWhere([
        localityIds ? sqlLocalityClause(Prisma.sql`sd.locality_id`, localityIds) : Prisma.empty,
        buildReadingSourceClause(filters.source),
      ])}
      ORDER BY sr.recorded_at DESC
    `,
  ]);

  const readingsByDevice = new Map();
  for (const row of latestRows) {
    const devId = Number(row.deviceId);
    if (!readingsByDevice.has(devId)) {
      readingsByDevice.set(devId, []);
    }
    const isSimulated = row.source === 'SIMULATED' || row.source === 'SIMULATOR';
    readingsByDevice.get(devId).push({
      parameter: row.parameter,
      value: Number(row.value),
      unit: row.unit,
      source: row.source,
      isSimulated,
      recordedAt: row.recordedAt,
      receivedAt: row.receivedAt,
    });
  }

  return {
    pollIntervalSeconds: 15,
    sourceFilter: filters.source || 'ALL',
    sensors: sensors.map((s) => {
      const readings = readingsByDevice.get(s.id) || [];
      return {
        sensorId: s.id,
        assetId: s.assetId,
        deviceName: s.deviceName,
        sensorType: s.sensorType,
        deviceStatus: s.deviceStatus,
        healthState: computeSensorHealthState(s),
        lastSeenAt: s.lastSeenAt,
        locality: s.locality,
        latestActualReadings: readings.filter((r) => !r.isSimulated),
        latestSimulatedReadings: readings.filter((r) => r.isSimulated),
      };
    }),
    generatedAt: new Date().toISOString(),
  };
};

/**
 * Lists active WARNING and CRITICAL sensor alerts separately for live dashboard visibility.
 */
export const getLiveActiveAlerts = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });

  const where = {
    status: { in: ['ACTIVE', 'ACKNOWLEDGED'] },
    ...(localityIds
      ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
      : {}),
  };

  const alerts = await prisma.sensorAlert.findMany({
    where,
    select: {
      id: true,
      deviceId: true,
      localityId: true,
      parameter: true,
      severity: true,
      status: true,
      anomalyType: true,
      humanReviewStatus: true,
      title: true,
      message: true,
      observedValue: true,
      thresholdValue: true,
      unit: true,
      occurrenceCount: true,
      firstDetectedAt: true,
      lastDetectedAt: true,
      device: { select: { id: true, assetId: true, deviceName: true, sensorType: true } },
      locality: { select: { id: true, name: true } },
    },
    orderBy: [{ severity: 'desc' }, { lastDetectedAt: 'desc' }],
    take: filters.limit ?? 20,
  });

  return {
    pollIntervalSeconds: 15,
    counts: {
      totalActive: alerts.length,
      warningCount: alerts.filter((a) => a.severity === 'WARNING').length,
      criticalCount: alerts.filter((a) => a.severity === 'CRITICAL').length,
    },
    warningAlerts: alerts.filter((a) => a.severity === 'WARNING'),
    criticalAlerts: alerts.filter((a) => a.severity === 'CRITICAL'),
    generatedAt: new Date().toISOString(),
  };
};

/**
 * Builds unified recent operational activity feed (incidents, assignments, alerts).
 */
export const getLiveActivityFeed = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });
  const limit = filters.limit ?? 20;

  const incWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};
  const assignWhere = localityIds
    ? { incident: { localityId: localityIds.length > 0 ? { in: localityIds } : -1 } }
    : {};

  const [recentIncidents, recentAssignments, recentAlerts] = await Promise.all([
    prisma.incident.findMany({
      where: incWhere,
      select: {
        id: true,
        category: true,
        priority: true,
        status: true,
        address: true,
        localityId: true,
        locality: { select: { id: true, name: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }),
    prisma.assignment.findMany({
      where: assignWhere,
      select: {
        id: true,
        incidentId: true,
        taskStatus: true,
        assignedAt: true,
        completedAt: true,
        groundTeam: { select: { id: true, name: true } },
        incident: { select: { localityId: true, category: true, address: true } },
      },
      orderBy: { assignedAt: 'desc' },
      take: limit,
    }),
    prisma.sensorAlert.findMany({
      where: incWhere,
      select: {
        id: true,
        parameter: true,
        severity: true,
        status: true,
        anomalyType: true,
        title: true,
        lastDetectedAt: true,
        device: { select: { assetId: true } },
        locality: { select: { id: true, name: true } },
      },
      orderBy: { lastDetectedAt: 'desc' },
      take: limit,
    }),
  ]);

  const timeline = [
    ...recentIncidents.map((inc) => ({
      activityType: 'INCIDENT',
      recordId: inc.id,
      summary: `${inc.category} (${inc.status}) at ${inc.address}`,
      severityOrPriority: inc.priority,
      localityId: inc.localityId,
      localityName: inc.locality?.name || null,
      timestamp: inc.updatedAt || inc.createdAt,
    })),
    ...recentAssignments.map((a) => ({
      activityType: 'ASSIGNMENT',
      recordId: a.id,
      summary: `Assignment #${a.id} for Incident #${a.incidentId} (${a.taskStatus}) — ${a.groundTeam?.name || 'Team'}`,
      severityOrPriority: a.taskStatus,
      localityId: a.incident?.localityId || null,
      localityName: null,
      timestamp: a.completedAt || a.assignedAt,
    })),
    ...recentAlerts.map((al) => ({
      activityType: 'SENSOR_ALERT',
      recordId: al.id,
      summary: `${al.title} (${al.status})`,
      severityOrPriority: al.severity,
      localityId: al.locality?.id || null,
      localityName: al.locality?.name || null,
      timestamp: al.lastDetectedAt,
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit);

  return {
    pollIntervalSeconds: 15,
    recentIncidents,
    recentAssignments,
    recentAlerts,
    activityFeed: timeline,
    generatedAt: new Date().toISOString(),
  };
};

/**
 * Combined Live Monitoring Dashboard payload for polling UI (reuses health, alerts, activity).
 */
export const getLiveMonitoringOverview = async ({ requester, filters = {} }) => {
  const localityIds = resolveAuthorizedLocalityIds({
    requester,
    requestedLocalityId: filters.localityId,
  });

  if (requester.role === ROLES.CITIZEN) {
    const [latestSensors, activeAlerts] = await Promise.all([
      getLiveLatestSensorReadings({ requester, filters }),
      getLiveActiveAlerts({ requester, filters }),
    ]);

    return {
      pollIntervalSeconds: 15,
      roleScope: ROLES.CITIZEN,
      localityIds,
      sensorHealthSummary: {
        total: latestSensors.sensors.length,
        online: latestSensors.sensors.filter((s) => s.healthState === 'ONLINE').length,
        offline: latestSensors.sensors.filter((s) => s.healthState === 'OFFLINE').length,
      },
      latestReadings: latestSensors.sensors.map((s) => ({
        assetId: s.assetId,
        healthState: s.healthState,
        lastSeenAt: s.lastSeenAt,
        locality: s.locality,
        latestActualReadings: s.latestActualReadings,
        latestSimulatedReadings: s.latestSimulatedReadings,
      })),
      activeAlerts: {
        counts: activeAlerts.counts,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  const [latestSensors, activeAlerts, activity] = await Promise.all([
    getLiveLatestSensorReadings({ requester, filters }),
    getLiveActiveAlerts({ requester, filters }),
    getLiveActivityFeed({ requester, filters }),
  ]);

  const healthCounts = {
    total: latestSensors.sensors.length,
    ONLINE: 0,
    OFFLINE: 0,
    INACTIVE: 0,
    MAINTENANCE: 0,
    NEVER_CONNECTED: 0,
  };
  for (const s of latestSensors.sensors) {
    healthCounts[s.healthState] = (healthCounts[s.healthState] || 0) + 1;
  }

  return {
    pollIntervalSeconds: 15,
    localityIds,
    sensorHealthSummary: healthCounts,
    sensors: latestSensors.sensors,
    alerts: activeAlerts,
    recentIncidents: activity.recentIncidents,
    recentAssignments: activity.recentAssignments,
    activityFeed: activity.activityFeed,
    generatedAt: new Date().toISOString(),
  };
};

export const getLiveLocalityMonitoring = async ({ requester, localityId, filters = {} }) => {
  const locality = await prisma.locality.findUnique({
    where: { id: localityId },
    select: { id: true, name: true, description: true },
  });

  if (!locality) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  const overview = await getLiveMonitoringOverview({
    requester,
    filters: { ...filters, localityId },
  });

  return {
    locality,
    ...overview,
  };
};
