import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import {
  SENSOR_DEVICE_STATUS,
  SENSOR_HEALTH_STATE,
  SENSOR_TYPE_ALLOWED_PARAMETERS,
} from '../constants/iot.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import {
  generateDeviceToken,
  hashDeviceToken,
} from '../middlewares/deviceAuth.middleware.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import {
  toCoordinateFloat,
  toQuantityFloat,
  toReadingFloat,
} from '../utils/numericPrecision.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const SENSOR_SAFE_SELECT = {
  id: true,
  deviceName: true,
  assetId: true,
  localityId: true,
  sensorType: true,
  deviceStatus: true,
  latitude: true,
  longitude: true,
  defaultUnit: true,
  tankHeightCm: true,
  tankCapacityLiters: true,
  lastSeenAt: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  locality: {
    select: {
      id: true,
      name: true,
    },
  },
  thresholds: {
    select: {
      id: true,
      parameter: true,
      unit: true,
      minWarning: true,
      maxWarning: true,
      minCritical: true,
      maxCritical: true,
      maxDelta: true,
      continuousMinutes: true,
      isActive: true,
      updatedAt: true,
    },
    orderBy: { parameter: 'asc' },
  },
};

/**
 * Dynamically infers sensor connectivity from deviceStatus, isActive, and lastSeenAt.
 */
export const computeSensorHealthState = (device) => {
  if (!device.isActive || device.deviceStatus === SENSOR_DEVICE_STATUS.INACTIVE) {
    return SENSOR_HEALTH_STATE.INACTIVE;
  }
  if (device.deviceStatus === SENSOR_DEVICE_STATUS.MAINTENANCE) {
    return SENSOR_HEALTH_STATE.MAINTENANCE;
  }
  if (!device.lastSeenAt) {
    return SENSOR_HEALTH_STATE.NEVER_CONNECTED;
  }

  const elapsedSeconds = (Date.now() - new Date(device.lastSeenAt).getTime()) / 1000;
  return elapsedSeconds <= env.iot.heartbeatTimeoutSeconds
    ? SENSOR_HEALTH_STATE.ONLINE
    : SENSOR_HEALTH_STATE.OFFLINE;
};

const enrichSensor = (sensor) => ({
  ...sensor,
  healthState: computeSensorHealthState(sensor),
});

/**
 * Admin-only: registers a new IoT sensor device and returns its plaintext token once.
 */
export const registerSensor = async (payload) => {
  const locality = await prisma.locality.findUnique({
    where: { id: payload.localityId },
    select: { id: true },
  });
  if (!locality) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  const existingAsset = await prisma.sensorDevice.findUnique({
    where: { assetId: payload.assetId },
    select: { id: true },
  });
  if (existingAsset) {
    throw ApiError.conflict(API_MESSAGES.SENSOR_ASSET_EXISTS);
  }

  const rawToken = generateDeviceToken();
  const deviceTokenHash = hashDeviceToken(rawToken);
  const isActive = payload.deviceStatus === SENSOR_DEVICE_STATUS.ACTIVE;
  const sensorId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.SENSOR_DEVICES);

  const sensor = await prisma.sensorDevice.create({
    data: {
      id: sensorId,
      deviceName: payload.deviceName,
      assetId: payload.assetId,
      deviceTokenHash,
      localityId: payload.localityId,
      sensorType: payload.sensorType,
      deviceStatus: payload.deviceStatus,
      isActive,
      latitude: toCoordinateFloat(payload.latitude),
      longitude: toCoordinateFloat(payload.longitude),
      defaultUnit: payload.defaultUnit ?? null,
      tankHeightCm:
        payload.tankHeightCm != null ? toQuantityFloat(payload.tankHeightCm) : null,
      tankCapacityLiters:
        payload.tankCapacityLiters != null
          ? toQuantityFloat(payload.tankCapacityLiters)
          : null,
    },
    select: SENSOR_SAFE_SELECT,
  });

  return {
    sensor: enrichSensor(sensor),
    deviceCredentials: {
      assetId: sensor.assetId,
      deviceToken: rawToken,
    },
  };
};

/**
 * Lists authorized sensors scoped by role and filters.
 */
export const listSensors = async ({ requester, filters }) => {
  const where = {};

  if (filters.sensorType) {
    where.sensorType = filters.sensorType;
  }
  if (filters.deviceStatus) {
    where.deviceStatus = filters.deviceStatus;
  }
  if (filters.search) {
    where.OR = [
      { deviceName: { contains: filters.search, mode: 'insensitive' } },
      { assetId: { contains: filters.search, mode: 'insensitive' } },
    ];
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

  const sensors = await prisma.sensorDevice.findMany({
    where,
    select: SENSOR_SAFE_SELECT,
    orderBy: { createdAt: 'desc' },
  });

  return sensors.map(enrichSensor);
};

/**
 * Retrieves detailed sensor configuration and health (never exposes deviceTokenHash).
 */
export const getSensorById = async ({ requester, sensorId }) => {
  const sensor = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: {
      ...SENSOR_SAFE_SELECT,
      _count: {
        select: {
          readings: true,
          alerts: true,
        },
      },
    },
  });

  if (!sensor) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(sensor.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  return enrichSensor(sensor);
};

/**
 * Admin-only: updates sensor configuration fields.
 */
export const updateSensor = async ({ sensorId, payload }) => {
  const existing = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: { id: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  if (payload.localityId) {
    const locality = await prisma.locality.findUnique({
      where: { id: payload.localityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
    }
  }

  const updated = await prisma.sensorDevice.update({
    where: { id: sensorId },
    data: {
      ...(payload.deviceName !== undefined ? { deviceName: payload.deviceName } : {}),
      ...(payload.localityId !== undefined ? { localityId: payload.localityId } : {}),
      ...(payload.sensorType !== undefined ? { sensorType: payload.sensorType } : {}),
      ...(payload.latitude !== undefined
        ? { latitude: toCoordinateFloat(payload.latitude) }
        : {}),
      ...(payload.longitude !== undefined
        ? { longitude: toCoordinateFloat(payload.longitude) }
        : {}),
      ...(payload.defaultUnit !== undefined ? { defaultUnit: payload.defaultUnit } : {}),
      ...(payload.tankHeightCm !== undefined
        ? {
            tankHeightCm:
              payload.tankHeightCm != null
                ? toQuantityFloat(payload.tankHeightCm)
                : null,
          }
        : {}),
      ...(payload.tankCapacityLiters !== undefined
        ? {
            tankCapacityLiters:
              payload.tankCapacityLiters != null
                ? toQuantityFloat(payload.tankCapacityLiters)
                : null,
          }
        : {}),
    },
    select: SENSOR_SAFE_SELECT,
  });

  return enrichSensor(updated);
};

/**
 * Admin-only: sets sensor deviceStatus (ACTIVE | INACTIVE | MAINTENANCE) and syncs isActive.
 */
export const updateSensorStatus = async ({ sensorId, deviceStatus }) => {
  const existing = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: { id: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  const updated = await prisma.sensorDevice.update({
    where: { id: sensorId },
    data: {
      deviceStatus,
      isActive: deviceStatus === SENSOR_DEVICE_STATUS.ACTIVE,
    },
    select: SENSOR_SAFE_SELECT,
  });

  return enrichSensor(updated);
};

/**
 * Admin-only: rotates device API token and immediately revokes the previous token.
 */
export const rotateDeviceToken = async (sensorId) => {
  const existing = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: { id: true, assetId: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  const rawToken = generateDeviceToken();
  const deviceTokenHash = hashDeviceToken(rawToken);

  await prisma.sensorDevice.update({
    where: { id: sensorId },
    data: { deviceTokenHash },
  });

  return {
    sensorId: existing.id,
    assetId: existing.assetId,
    deviceToken: rawToken,
  };
};

/**
 * Admin-only: creates or updates threshold configuration for a sensor and parameter.
 */
export const upsertSensorThreshold = async ({ sensorId, payload }) => {
  const sensor = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: { id: true, sensorType: true },
  });

  if (!sensor) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  const allowedParams = SENSOR_TYPE_ALLOWED_PARAMETERS[sensor.sensorType] || [];
  if (!allowedParams.includes(payload.parameter)) {
    throw ApiError.badRequest(
      `Parameter ${payload.parameter} is incompatible with sensor type ${sensor.sensorType}`
    );
  }

  const existingThreshold = await prisma.sensorThreshold.findUnique({
    where: {
      deviceId_parameter: {
        deviceId: sensorId,
        parameter: payload.parameter,
      },
    },
    select: { id: true },
  });

  const normalizedValues = {
    unit: payload.unit,
    minWarning:
      payload.minWarning != null ? toReadingFloat(payload.minWarning) : null,
    maxWarning:
      payload.maxWarning != null ? toReadingFloat(payload.maxWarning) : null,
    minCritical:
      payload.minCritical != null ? toReadingFloat(payload.minCritical) : null,
    maxCritical:
      payload.maxCritical != null ? toReadingFloat(payload.maxCritical) : null,
    maxDelta: payload.maxDelta != null ? toReadingFloat(payload.maxDelta) : null,
    continuousMinutes: payload.continuousMinutes ?? null,
    isActive: payload.isActive,
  };

  if (existingThreshold) {
    return prisma.sensorThreshold.update({
      where: { id: existingThreshold.id },
      data: normalizedValues,
    });
  }

  const thresholdId = await getNextSequenceId(
    prisma,
    COUNTER_COLLECTIONS.SENSOR_THRESHOLDS
  );

  return prisma.sensorThreshold.upsert({
    where: {
      deviceId_parameter: {
        deviceId: sensorId,
        parameter: payload.parameter,
      },
    },
    update: normalizedValues,
    create: {
      id: thresholdId,
      deviceId: sensorId,
      parameter: payload.parameter,
      ...normalizedValues,
    },
  });
};

/**
 * Returns sensor connectivity and operational health status.
 */
export const getSensorHealth = async ({ requester, sensorId }) => {
  const sensor = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: {
      id: true,
      assetId: true,
      deviceName: true,
      localityId: true,
      sensorType: true,
      deviceStatus: true,
      isActive: true,
      lastSeenAt: true,
      locality: { select: { id: true, name: true } },
    },
  });

  if (!sensor) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(sensor.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  const activeAlertsCount = await prisma.sensorAlert.count({
    where: {
      deviceId: sensorId,
      status: { in: ['ACTIVE', 'ACKNOWLEDGED'] },
    },
  });

  return {
    sensorId: sensor.id,
    assetId: sensor.assetId,
    deviceName: sensor.deviceName,
    locality: sensor.locality,
    sensorType: sensor.sensorType,
    deviceStatus: sensor.deviceStatus,
    isActive: sensor.isActive,
    healthState: computeSensorHealthState(sensor),
    lastSeenAt: sensor.lastSeenAt,
    heartbeatTimeoutSeconds: env.iot.heartbeatTimeoutSeconds,
    activeAlertsCount,
  };
};

/**
 * Admin-only: system-wide sensor connectivity summary.
 */
export const getSensorHealthSummary = async () => {
  const sensors = await prisma.sensorDevice.findMany({
    select: {
      id: true,
      assetId: true,
      deviceName: true,
      localityId: true,
      deviceStatus: true,
      isActive: true,
      lastSeenAt: true,
    },
  });

  const summary = {
    total: sensors.length,
    online: 0,
    offline: 0,
    neverConnected: 0,
    inactive: 0,
    maintenance: 0,
    heartbeatTimeoutSeconds: env.iot.heartbeatTimeoutSeconds,
    offlineSensors: [],
  };

  for (const sensor of sensors) {
    const state = computeSensorHealthState(sensor);
    if (state === SENSOR_HEALTH_STATE.ONLINE) {
      summary.online += 1;
    } else if (state === SENSOR_HEALTH_STATE.OFFLINE) {
      summary.offline += 1;
      summary.offlineSensors.push({
        id: sensor.id,
        assetId: sensor.assetId,
        deviceName: sensor.deviceName,
        localityId: sensor.localityId,
        lastSeenAt: sensor.lastSeenAt,
      });
    } else if (state === SENSOR_HEALTH_STATE.NEVER_CONNECTED) {
      summary.neverConnected += 1;
    } else if (state === SENSOR_HEALTH_STATE.INACTIVE) {
      summary.inactive += 1;
    } else if (state === SENSOR_HEALTH_STATE.MAINTENANCE) {
      summary.maintenance += 1;
    }
  }

  return summary;
};
