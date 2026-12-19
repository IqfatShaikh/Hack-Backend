import { prisma, runTransaction } from '../config/database.js';
import {
  SENSOR_DEVICE_STATUS,
  SENSOR_PARAMETER,
  SENSOR_TYPE_ALLOWED_PARAMETERS,
} from '../constants/iot.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import { toReadingFloat } from '../utils/numericPrecision.js';
import { evaluateReadingThresholds } from './sensorAlert.service.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const READING_INCLUDE = {
  device: {
    select: {
      id: true,
      assetId: true,
      deviceName: true,
      sensorType: true,
      localityId: true,
      tankHeightCm: true,
      tankCapacityLiters: true,
    },
  },
};

const computeEstimatedVolume = (reading, device) => {
  if (
    reading.parameter !== SENSOR_PARAMETER.WATER_LEVEL ||
    device.tankCapacityLiters == null
  ) {
    return null;
  }

  const val = Number(reading.value);
  const capacity = Number(device.tankCapacityLiters);
  const unit = reading.unit.toUpperCase();

  if (unit === '%' || unit === 'PERCENT') {
    return Number(((Math.max(0, Math.min(100, val)) / 100) * capacity).toFixed(2));
  }
  if (unit === 'CM' && device.tankHeightCm != null && Number(device.tankHeightCm) > 0) {
    const ratio = Math.max(0, Math.min(1, val / Number(device.tankHeightCm)));
    return Number((ratio * capacity).toFixed(2));
  }
  return null;
};

const formatReadingResponse = (reading) => {
  const estimatedVolumeLiters = reading.device
    ? computeEstimatedVolume(reading, reading.device)
    : null;

  return {
    ...reading,
    ...(estimatedVolumeLiters !== null ? { estimatedVolumeLiters } : {}),
  };
};

/**
 * Core transactional reading ingestion used by physical ESP32 ingestion and authorized simulation.
 */
const persistReadingWithEvaluation = async ({
  device,
  payload,
  source,
  updateLastSeen,
}) => {
  const allowedParams = SENSOR_TYPE_ALLOWED_PARAMETERS[device.sensorType] || [];
  if (!allowedParams.includes(payload.parameter)) {
    throw ApiError.badRequest(
      `Parameter ${payload.parameter} is incompatible with sensor type ${device.sensorType}`
    );
  }

  const recordedAtDate = new Date(payload.recordedAt);

  try {
    return await runTransaction(async (tx) => {
      // Touch device record in tx to serialize concurrent threshold evaluation cleanly under MongoDB transactions
      await tx.sensorDevice.update({
        where: { id: device.id },
        data: updateLastSeen ? { lastSeenAt: new Date() } : { updatedAt: new Date() },
        select: { id: true },
      });

      if (payload.idempotencyKey) {
        const existingReading = await tx.sensorReading.findFirst({
          where: { idempotencyKey: payload.idempotencyKey },
          include: READING_INCLUDE,
        });

        if (existingReading) {
          return {
            duplicate: true,
            reading: formatReadingResponse(existingReading),
            evaluation: { evaluated: false, status: 'IDEMPOTENT_REPLAY', alert: null },
          };
        }
      }

      const readingId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.SENSOR_READINGS);
      const reading = await tx.sensorReading.create({
        data: {
          id: readingId,
          deviceId: device.id,
          parameter: payload.parameter,
          value: toReadingFloat(payload.value),
          unit: payload.unit,
          recordedAt: recordedAtDate,
          source,
          idempotencyKey: payload.idempotencyKey ?? null,
        },
        include: READING_INCLUDE,
      });

      const evaluation = await evaluateReadingThresholds({
        device,
        reading,
        tx,
      });

      return {
        duplicate: false,
        reading: formatReadingResponse(reading),
        evaluation,
      };
    });
  } catch (err) {
    if (err?.code === 'P2002' && payload.idempotencyKey) {
      const existingReading = await prisma.sensorReading.findFirst({
        where: { idempotencyKey: payload.idempotencyKey },
        include: READING_INCLUDE,
      });
      if (existingReading) {
        return {
          duplicate: true,
          reading: formatReadingResponse(existingReading),
          evaluation: { evaluated: false, status: 'IDEMPOTENT_REPLAY', alert: null },
        };
      }
    }
    throw err;
  }
};

/**
 * Ingests an authenticated physical device reading (ACTUAL / MQTT / HTTP_WEBHOOK).
 */
export const ingestAuthenticatedDeviceReading = async ({ device, payload }) => {
  return persistReadingWithEvaluation({
    device,
    payload,
    source: payload.source || 'ACTUAL',
    updateLastSeen: true,
  });
};

/**
 * Admin-only: ingests a controlled simulated reading (SIMULATED / SIMULATOR) without updating physical lastSeenAt.
 */
export const ingestSimulatedReading = async ({ payload }) => {
  const device = await prisma.sensorDevice.findUnique({
    where: { id: payload.sensorId },
    include: {
      locality: {
        select: {
          id: true,
          name: true,
          localityHeadId: true,
        },
      },
    },
  });

  if (!device) {
    throw ApiError.notFound(API_MESSAGES.SENSOR_NOT_FOUND);
  }

  if (!device.isActive || device.deviceStatus === SENSOR_DEVICE_STATUS.INACTIVE) {
    throw ApiError.forbidden(API_MESSAGES.DEVICE_INACTIVE);
  }

  if (device.deviceStatus === SENSOR_DEVICE_STATUS.MAINTENANCE) {
    throw ApiError.forbidden(API_MESSAGES.DEVICE_MAINTENANCE);
  }

  return persistReadingWithEvaluation({
    device,
    payload,
    source: payload.source || 'SIMULATED',
    updateLastSeen: false,
  });
};

/**
 * Lists historical readings scoped by role and filters.
 */
export const listReadings = async ({ requester, filters }) => {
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
  if (filters.source) {
    where.source = filters.source;
  }
  if (filters.startDate || filters.endDate) {
    where.recordedAt = {
      ...(filters.startDate ? { gte: new Date(filters.startDate) } : {}),
      ...(filters.endDate ? { lte: new Date(filters.endDate) } : {}),
    };
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (filters.localityId && !permittedIds.includes(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    where.device = {
      localityId: filters.localityId
        ? filters.localityId
        : { in: permittedIds },
    };
  } else if (filters.localityId) {
    where.device = { localityId: filters.localityId };
  }

  const [readings, total] = await Promise.all([
    prisma.sensorReading.findMany({
      where,
      include: READING_INCLUDE,
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.sensorReading.count({ where }),
  ]);

  return {
    readings: readings.map(formatReadingResponse),
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  };
};

/**
 * Lists historical readings for a single sensor respecting locality scope.
 */
export const getSensorReadingHistory = async ({ requester, sensorId, filters }) => {
  const sensor = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: { id: true, localityId: true },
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

  return listReadings({
    requester,
    filters: { ...filters, sensorId },
  });
};

/**
 * Retrieves the latest reading for a specific sensor respecting locality scope.
 */
export const getLatestSensorReading = async ({ requester, sensorId }) => {
  const sensor = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: { id: true, localityId: true },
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

  const latest = await prisma.sensorReading.findFirst({
    where: { deviceId: sensorId },
    include: READING_INCLUDE,
    orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
  });

  return latest ? formatReadingResponse(latest) : null;
};
