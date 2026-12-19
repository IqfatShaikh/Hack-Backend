import { prisma } from '../config/database.js';
import { ALERT_SEVERITY, ALERT_STATUS } from '../constants/iot.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import { toReadingFloat } from '../utils/numericPrecision.js';
import { createBulkNotifications } from './notification.service.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const ALERT_INCLUDE = {
  device: {
    select: {
      id: true,
      assetId: true,
      deviceName: true,
      sensorType: true,
      localityId: true,
    },
  },
  locality: {
    select: {
      id: true,
      name: true,
    },
  },
  latestReading: {
    select: {
      id: true,
      parameter: true,
      value: true,
      unit: true,
      source: true,
      recordedAt: true,
    },
  },
  acknowledgedBy: {
    select: {
      id: true,
      name: true,
      role: true,
    },
  },
  reviewedBy: {
    select: {
      id: true,
      name: true,
      role: true,
    },
  },
  suggestedIncident: {
    select: {
      id: true,
      category: true,
      status: true,
      address: true,
    },
  },
};

const classifyAnomalyType = ({
  parameter,
  conditionLabel,
  existingAlert,
  isContinuous,
}) => {
  if (isContinuous) {
    return parameter === 'FLOW_RATE' ? 'CONTINUOUS_FLOW' : 'CONTINUOUS_VIOLATION';
  }
  if (conditionLabel && conditionLabel.includes('sudden change')) {
    return 'SUDDEN_DELTA';
  }
  if (existingAlert && existingAlert.occurrenceCount >= 2) {
    return 'REPEATED_ABNORMAL';
  }
  if (parameter === 'FLOW_RATE') {
    return 'FLOW_ANOMALY';
  }
  if (parameter === 'PRESSURE') {
    return 'PRESSURE_ANOMALY';
  }
  return 'THRESHOLD_BREACH';
};

/**
 * Resolves active Admins + relevant Locality Head recipient IDs for sensor alerts.
 */
const getAlertRecipientIds = async (locality, tx) => {
  const admins = await tx.user.findMany({
    where: { role: ROLES.ADMIN, isActive: true },
    select: { id: true },
  });

  const ids = new Set(admins.map((a) => a.id));
  if (locality?.localityHeadId) {
    ids.add(locality.localityHeadId);
  }
  return Array.from(ids);
};

/**
 * Evaluates a newly ingested reading against configured SensorThreshold rules,
 * manages deduplicated SensorAlert lifecycle, and emits SENSOR_ALERT notifications.
 */
export const evaluateReadingThresholds = async ({ device, reading, tx }) => {
  const threshold = await tx.sensorThreshold.findUnique({
    where: {
      deviceId_parameter: {
        deviceId: device.id,
        parameter: reading.parameter,
      },
    },
  });

  if (!threshold || !threshold.isActive) {
    return { evaluated: false, status: 'NO_THRESHOLD', alert: null };
  }

  if (reading.unit.toUpperCase() !== threshold.unit.toUpperCase()) {
    throw ApiError.badRequest(
      `Reading unit '${reading.unit}' does not match configured threshold unit '${threshold.unit}' for ${reading.parameter}`
    );
  }

  const val = Number(reading.value);
  let violationSeverity = null;
  let violatedThresholdValue = null;
  let conditionLabel = null;

  // 1. Critical bounds check
  if (threshold.minCritical != null && val < Number(threshold.minCritical)) {
    violationSeverity = ALERT_SEVERITY.CRITICAL;
    violatedThresholdValue = Number(threshold.minCritical);
    conditionLabel = `below critical minimum (${violatedThresholdValue} ${reading.unit})`;
  } else if (threshold.maxCritical != null && val > Number(threshold.maxCritical)) {
    violationSeverity = ALERT_SEVERITY.CRITICAL;
    violatedThresholdValue = Number(threshold.maxCritical);
    conditionLabel = `above critical maximum (${violatedThresholdValue} ${reading.unit})`;
  } else if (threshold.minWarning != null && val < Number(threshold.minWarning)) {
    // 2. Warning bounds check
    violationSeverity = ALERT_SEVERITY.WARNING;
    violatedThresholdValue = Number(threshold.minWarning);
    conditionLabel = `below warning minimum (${violatedThresholdValue} ${reading.unit})`;
  } else if (threshold.maxWarning != null && val > Number(threshold.maxWarning)) {
    violationSeverity = ALERT_SEVERITY.WARNING;
    violatedThresholdValue = Number(threshold.maxWarning);
    conditionLabel = `above warning maximum (${violatedThresholdValue} ${reading.unit})`;
  }

  // 3. Sudden delta check against previous reading
  if (threshold.maxDelta != null) {
    const prevReading = await tx.sensorReading.findFirst({
      where: {
        deviceId: device.id,
        parameter: reading.parameter,
        id: { not: reading.id },
        recordedAt: { lte: reading.recordedAt },
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { value: true },
    });

    if (prevReading) {
      const delta = Math.abs(val - Number(prevReading.value));
      const maxDelta = Number(threshold.maxDelta);
      if (delta > maxDelta && !violationSeverity) {
        violationSeverity = ALERT_SEVERITY.WARNING;
        violatedThresholdValue = maxDelta;
        conditionLabel = `sudden change of ${delta.toFixed(2)} ${reading.unit} exceeding max delta (${maxDelta} ${reading.unit})`;
      }
    }
  }

  // 4. Check existing ACTIVE or ACKNOWLEDGED alert for deduplication / recovery
  const existingAlert = await tx.sensorAlert.findFirst({
    where: {
      deviceId: device.id,
      parameter: reading.parameter,
      status: { in: [ALERT_STATUS.ACTIVE, ALERT_STATUS.ACKNOWLEDGED] },
    },
    orderBy: { id: 'desc' },
  });

  // 5. Continuous duration escalation if WARNING persists >= continuousMinutes
  let isContinuousViolation = false;
  if (
    violationSeverity === ALERT_SEVERITY.WARNING &&
    threshold.continuousMinutes != null &&
    existingAlert
  ) {
    const elapsedMinutes =
      (new Date(reading.recordedAt).getTime() -
        new Date(existingAlert.firstDetectedAt).getTime()) /
      60000;
    if (elapsedMinutes >= threshold.continuousMinutes) {
      violationSeverity = ALERT_SEVERITY.CRITICAL;
      isContinuousViolation = true;
      conditionLabel = `${conditionLabel} continuously for >= ${threshold.continuousMinutes} minutes`;
    }
  }

  const recipientIds = await getAlertRecipientIds(device.locality, tx);

  // Violation path
  if (violationSeverity) {
    const anomalyType = classifyAnomalyType({
      parameter: reading.parameter,
      conditionLabel,
      existingAlert,
      isContinuous: isContinuousViolation,
    });
    const severityWord =
      violationSeverity === ALERT_SEVERITY.CRITICAL
        ? 'Critical reading'
        : 'Warning reading';
    const title = `${severityWord}: ${device.assetId} ${reading.parameter}`;
    const message = `${severityWord} on ${device.deviceName} (${device.assetId}) in ${device.locality.name}: ${reading.parameter} observed at ${val} ${reading.unit}, ${conditionLabel}. Recorded at ${reading.recordedAt.toISOString()}. Requires inspection.`;

    if (existingAlert) {
      const isEscalation =
        existingAlert.severity === ALERT_SEVERITY.WARNING &&
        violationSeverity === ALERT_SEVERITY.CRITICAL;

      const updatedAlert = await tx.sensorAlert.update({
        where: { id: existingAlert.id },
        data: {
          latestReadingId: reading.id,
          observedValue: toReadingFloat(reading.value),
          lastDetectedAt: reading.recordedAt,
          occurrenceCount: { increment: 1 },
          anomalyType,
          ...(isEscalation
            ? {
                severity: ALERT_SEVERITY.CRITICAL,
                thresholdValue: toReadingFloat(violatedThresholdValue),
                title,
                message,
              }
            : {}),
        },
        include: ALERT_INCLUDE,
      });

      // Notify only on WARNING -> CRITICAL escalation (prevents alert spam)
      if (isEscalation && recipientIds.length > 0) {
        await createBulkNotifications(
          {
            recipientIds,
            title: `Escalated Alert (#${updatedAlert.id}): ${device.assetId}`,
            message: `${message} (Alert #${updatedAlert.id})`,
            eventType: 'SENSOR_ALERT',
            relatedRecordId: updatedAlert.id,
          },
          tx
        );
      }

      return {
        evaluated: true,
        status: isEscalation ? 'ESCALATED' : 'DEDUPLICATED',
        alert: updatedAlert,
      };
    }

    const alertId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.SENSOR_ALERTS);
    const createdAlert = await tx.sensorAlert.create({
      data: {
        id: alertId,
        deviceId: device.id,
        localityId: device.localityId,
        parameter: reading.parameter,
        latestReadingId: reading.id,
        severity: violationSeverity,
        status: ALERT_STATUS.ACTIVE,
        title,
        message,
        observedValue: toReadingFloat(reading.value),
        thresholdValue: toReadingFloat(violatedThresholdValue),
        unit: reading.unit,
        occurrenceCount: 1,
        anomalyType,
        humanReviewStatus: 'PENDING_REVIEW',
        firstDetectedAt: reading.recordedAt,
        lastDetectedAt: reading.recordedAt,
      },
      include: ALERT_INCLUDE,
    });

    if (recipientIds.length > 0) {
      await createBulkNotifications(
        {
          recipientIds,
          title,
          message: `${message} (Alert #${createdAlert.id})`,
          eventType: 'SENSOR_ALERT',
          relatedRecordId: createdAlert.id,
        },
        tx
      );
    }

    return {
      evaluated: true,
      status: 'ALERT_CREATED',
      alert: createdAlert,
    };
  }

  // Normal reading -> resolve active/acknowledged alert if one exists
  if (existingAlert) {
    const resolvedAlert = await tx.sensorAlert.update({
      where: { id: existingAlert.id },
      data: {
        status: ALERT_STATUS.RESOLVED,
        latestReadingId: reading.id,
        resolvedAt: new Date(),
      },
      include: ALERT_INCLUDE,
    });

    if (recipientIds.length > 0) {
      await createBulkNotifications(
        {
          recipientIds,
          title: `Recovered: ${device.assetId} ${reading.parameter}`,
          message: `Normal reading on ${device.deviceName} (${device.assetId}) in ${device.locality.name}: ${reading.parameter} returned to ${val} ${reading.unit} at ${reading.recordedAt.toISOString()}. Alert #${resolvedAlert.id} resolved.`,
          eventType: 'SENSOR_ALERT',
          relatedRecordId: resolvedAlert.id,
        },
        tx
      );
    }

    return {
      evaluated: true,
      status: 'RECOVERED',
      alert: resolvedAlert,
    };
  }

  return { evaluated: true, status: 'NORMAL', alert: null };
};

/**
 * Lists sensor alerts scoped strictly by role and locality.
 */
export const listSensorAlerts = async ({ requester, filters }) => {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const where = {};
  if (filters.sensorId) {
    where.deviceId = filters.sensorId;
  }
  if (filters.parameter) {
    where.parameter = filters.parameter;
  }
  if (filters.severity) {
    where.severity = filters.severity;
  }
  if (filters.status) {
    where.status = filters.status;
  }
  if (filters.anomalyType) {
    where.anomalyType = filters.anomalyType;
  }
  if (filters.humanReviewStatus) {
    where.humanReviewStatus = filters.humanReviewStatus;
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (filters.localityId && !permittedIds.includes(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    where.localityId = filters.localityId
      ? filters.localityId
      : { in: permittedIds };
  } else if (filters.localityId) {
    where.localityId = filters.localityId;
  }

  const [alerts, total] = await Promise.all([
    prisma.sensorAlert.findMany({
      where,
      include: ALERT_INCLUDE,
      orderBy: [{ lastDetectedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.sensorAlert.count({ where }),
  ]);

  return {
    alerts,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  };
};

/**
 * Retrieves single sensor alert respecting locality scope.
 */
export const getSensorAlertById = async ({ requester, alertId }) => {
  const alert = await prisma.sensorAlert.findUnique({
    where: { id: alertId },
    include: ALERT_INCLUDE,
  });

  if (!alert) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_ALERT_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(alert.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  return alert;
};

/**
 * Acknowledges an ACTIVE sensor alert while preserving original firstDetectedAt.
 */
export const acknowledgeSensorAlert = async ({ requester, alertId }) => {
  const existing = await prisma.sensorAlert.findUnique({
    where: { id: alertId },
    select: { id: true, localityId: true, status: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_ALERT_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(existing.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  if (existing.status === ALERT_STATUS.RESOLVED) {
    throw ApiError.badRequest('Cannot acknowledge an already resolved sensor alert');
  }

  if (existing.status === ALERT_STATUS.ACKNOWLEDGED) {
    return prisma.sensorAlert.findUnique({
      where: { id: alertId },
      include: ALERT_INCLUDE,
    });
  }

  return prisma.sensorAlert.update({
    where: { id: alertId },
    data: {
      status: ALERT_STATUS.ACKNOWLEDGED,
      acknowledgedById: requester.id,
      acknowledgedAt: new Date(),
    },
    include: ALERT_INCLUDE,
  });
};

const haversineDistanceKm = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

/**
 * Suggests candidate open incidents in the same locality near a sensor alert (advisory only; never auto-creates incidents).
 */
export const getSensorAlertSuggestedIncidents = async ({ requester, alertId }) => {
  const alert = await prisma.sensorAlert.findUnique({
    where: { id: alertId },
    include: {
      device: { select: { id: true, assetId: true, latitude: true, longitude: true } },
    },
  });

  if (!alert) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_ALERT_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(alert.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  const candidates = await prisma.incident.findMany({
    where: {
      localityId: alert.localityId,
      status: { notIn: ['CLOSED', 'REJECTED', 'DUPLICATE'] },
    },
    select: {
      id: true,
      category: true,
      priority: true,
      status: true,
      address: true,
      latitude: true,
      longitude: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });

  const devLat = Number(alert.device.latitude);
  const devLng = Number(alert.device.longitude);

  const suggestions = candidates
    .map((inc) => ({
      ...inc,
      distanceKm: Number(
        haversineDistanceKm(devLat, devLng, Number(inc.latitude), Number(inc.longitude)).toFixed(3)
      ),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 5);

  return {
    alertId: alert.id,
    deviceAssetId: alert.device.assetId,
    localityId: alert.localityId,
    advisoryNote:
      'Candidate incidents in the same locality ranked by proximity to sensor coordinates. Human verification required.',
    suggestedIncidents: suggestions,
  };
};

/**
 * Records Admin or scoped Locality Head human review on a sensor anomaly and optionally links a candidate incident.
 */
export const reviewSensorAlertAnomaly = async ({
  requester,
  alertId,
  humanReviewStatus,
  reviewNote,
  suggestedIncidentId,
}) => {
  const existing = await prisma.sensorAlert.findUnique({
    where: { id: alertId },
    select: { id: true, localityId: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_ALERT_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(existing.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  if (suggestedIncidentId !== undefined && suggestedIncidentId !== null) {
    const incident = await prisma.incident.findUnique({
      where: { id: suggestedIncidentId },
      select: { id: true, localityId: true },
    });
    if (!incident) {
      throw ApiError.notFound('Suggested incident not found');
    }
    if (incident.localityId !== existing.localityId) {
      throw ApiError.badRequest(
        'Suggested incident must belong to the same locality as the sensor alert'
      );
    }
  }

  return prisma.sensorAlert.update({
    where: { id: alertId },
    data: {
      humanReviewStatus,
      reviewedById: requester.id,
      reviewedAt: new Date(),
      ...(reviewNote !== undefined ? { reviewNote } : {}),
      ...(suggestedIncidentId !== undefined ? { suggestedIncidentId } : {}),
    },
    include: ALERT_INCLUDE,
  });
};
