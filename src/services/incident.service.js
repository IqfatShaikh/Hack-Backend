import { prisma, runTransaction } from '../config/database.js';
import {
  INCIDENT_STATUS,
  INCIDENT_STATUS_TRANSITIONS,
  UNRESOLVED_INCIDENT_STATUSES,
} from '../constants/incidents.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import {
  COUNTER_COLLECTIONS,
  allocateSequenceIds,
  getNextSequenceId,
} from '../utils/idGenerator.js';
import { toCoordinateFloat } from '../utils/numericPrecision.js';
import {
  deleteStoredAsset,
  storeIncidentMediaFile,
  validateMediaFile,
} from './mediaStorage.service.js';
import { createNotification } from './notification.service.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const INCIDENT_PUBLIC_SELECT = {
  id: true,
  reporterId: true,
  localityId: true,
  category: true,
  description: true,
  latitude: true,
  longitude: true,
  address: true,
  locationSource: true,
  source: true,
  priority: true,
  status: true,
  duplicateOfId: true,
  createdAt: true,
  updatedAt: true,
  reporter: {
    select: {
      id: true,
      name: true,
      role: true,
    },
  },
  locality: {
    select: {
      id: true,
      name: true,
    },
  },
  duplicateOf: {
    select: {
      id: true,
      category: true,
      status: true,
    },
  },
  media: {
    select: {
      id: true,
      mediaUrl: true,
      mediaType: true,
      mimeType: true,
      fileSizeBytes: true,
      evidenceStage: true,
      uploadedById: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  assignments: {
    select: {
      id: true,
      groundTeamId: true,
      assignedBy: true,
      taskStatus: true,
      inspectionNotes: true,
      repairSummary: true,
      inspectedAt: true,
      assignedAt: true,
      completedAt: true,
      groundTeam: {
        select: {
          id: true,
          name: true,
          role: true,
        },
      },
    },
    orderBy: { assignedAt: 'desc' },
  },
};

const buildIncidentSelectForRole = (role) => ({
  ...INCIDENT_PUBLIC_SELECT,
  ...(role === ROLES.ADMIN || role === ROLES.LOCALITY_HEAD
    ? { internalNotes: true }
    : {}),
});

/**
 * Verifies the caller has permission to access a specific incident.
 */
export const assertIncidentAccess = async ({ requester, incidentId }) => {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: {
      id: true,
      reporterId: true,
      localityId: true,
      status: true,
      priority: true,
      duplicateOfId: true,
      assignments: {
        select: {
          id: true,
          groundTeamId: true,
          taskStatus: true,
        },
      },
    },
  });

  if (!incident) {
    throw ApiError.notFound(API_MESSAGES.INCIDENT_NOT_FOUND);
  }

  if (requester.role === ROLES.ADMIN) {
    return incident;
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(incident.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    return incident;
  }

  if (requester.role === ROLES.GROUND_TEAM) {
    const isAssigned = incident.assignments.some(
      (a) => a.groundTeamId === requester.id
    );
    if (!isAssigned) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_INCIDENT_ACCESS);
    }
    return incident;
  }

  // CITIZEN: strictly own reported incidents
  if (incident.reporterId !== requester.id) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_INCIDENT_ACCESS);
  }

  return incident;
};

/**
 * Submits a new water leakage / damaged pipeline incident report.
 */
export const createIncident = async ({ requester, payload }) => {
  const targetLocalityId = payload.localityId ?? requester.localityId;

  if (!targetLocalityId) {
    throw ApiError.badRequest(
      'localityId is required when your profile is not linked to a locality'
    );
  }

  const locality = await prisma.locality.findUnique({
    where: { id: targetLocalityId },
    select: { id: true, name: true, localityHeadId: true },
  });

  if (!locality) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  return runTransaction(async (tx) => {
    const incidentId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.INCIDENTS);
    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);

    const incident = await tx.incident.create({
      data: {
        id: incidentId,
        reporterId: requester.id,
        localityId: locality.id,
        category: payload.category,
        description: payload.description,
        latitude: toCoordinateFloat(payload.latitude),
        longitude: toCoordinateFloat(payload.longitude),
        address: payload.address,
        locationSource: payload.locationSource || 'GPS',
        source: payload.source || 'CITIZEN_APP',
        priority: 'MEDIUM',
        status: INCIDENT_STATUS.SUBMITTED,
      },
      select: buildIncidentSelectForRole(requester.role),
    });

    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'INCIDENT',
        recordId: incident.id,
        oldStatus: null,
        newStatus: INCIDENT_STATUS.SUBMITTED,
        changedBy: requester.id,
        note: 'Incident report submitted.',
      },
    });

    if (locality.localityHeadId && locality.localityHeadId !== requester.id) {
      await createNotification(
        {
          recipientId: locality.localityHeadId,
          title: `New ${payload.category.replace(/_/g, ' ')} Report`,
          message: `Incident #${incident.id} reported in ${locality.name}: ${payload.address}`,
          eventType: 'INCIDENT_REPORTED',
          relatedRecordId: incident.id,
        },
        tx
      );
    }

    return incident;
  });
};

/**
 * Lists incidents scoped strictly by caller role and filters.
 */
export const listIncidents = async ({ requester, filters }) => {
  const where = {};

  if (filters.status) {
    where.status = filters.status;
  } else if (filters.unresolvedOnly) {
    where.status = { in: UNRESOLVED_INCIDENT_STATUSES };
  }

  if (filters.priority) {
    where.priority = filters.priority;
  }
  if (filters.category) {
    where.category = filters.category;
  }
  if (filters.search) {
    where.OR = [
      { description: { contains: filters.search, mode: 'insensitive' } },
      { address: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  if (requester.role === ROLES.CITIZEN) {
    where.reporterId = requester.id;
    if (filters.localityId) {
      where.localityId = filters.localityId;
    }
  } else if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (filters.localityId && !permittedIds.includes(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    where.localityId = filters.localityId ? filters.localityId : { in: permittedIds };
  } else if (requester.role === ROLES.GROUND_TEAM) {
    where.assignments = {
      some: { groundTeamId: requester.id },
    };
  } else if (filters.localityId) {
    where.localityId = filters.localityId;
  }

  return prisma.incident.findMany({
    where,
    select: buildIncidentSelectForRole(requester.role),
    orderBy: { createdAt: 'desc' },
  });
};

/**
 * Retrieves full incident details + complete status history.
 */
export const getIncidentById = async ({ requester, incidentId }) => {
  await assertIncidentAccess({ requester, incidentId });

  const [incident, statusHistory] = await Promise.all([
    prisma.incident.findUnique({
      where: { id: incidentId },
      select: buildIncidentSelectForRole(requester.role),
    }),
    prisma.statusHistory.findMany({
      where: {
        recordType: 'INCIDENT',
        recordId: incidentId,
      },
      include: {
        changer: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  return {
    ...incident,
    statusHistory,
  };
};

/**
 * Updates permitted incident fields (priority/notes/duplicate for Head/Admin; pre-review edits for Citizen).
 */
export const updateIncidentDetails = async ({ requester, incidentId, payload }) => {
  const incident = await assertIncidentAccess({ requester, incidentId });

  if (requester.role === ROLES.GROUND_TEAM) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE);
  }

  if (requester.role === ROLES.CITIZEN) {
    if (
      payload.priority !== undefined ||
      payload.internalNotes !== undefined ||
      payload.duplicateOfId !== undefined
    ) {
      throw ApiError.forbidden(
        'Citizens cannot set priority, internal notes, or duplicate links'
      );
    }

    if (incident.status !== INCIDENT_STATUS.SUBMITTED) {
      throw ApiError.badRequest(
        'Incident report can only be edited while in SUBMITTED status'
      );
    }
  }

  if (payload.duplicateOfId !== undefined && payload.duplicateOfId !== null) {
    if (payload.duplicateOfId === incidentId) {
      throw ApiError.badRequest('An incident cannot be marked as a duplicate of itself');
    }
    const target = await prisma.incident.findUnique({
      where: { id: payload.duplicateOfId },
      select: { id: true },
    });
    if (!target) {
      throw ApiError.notFound('Referenced original incident for duplicateOfId not found');
    }
  }

  return prisma.incident.update({
    where: { id: incidentId },
    data: {
      ...(payload.category !== undefined ? { category: payload.category } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.latitude !== undefined ? { latitude: String(payload.latitude) } : {}),
      ...(payload.longitude !== undefined ? { longitude: String(payload.longitude) } : {}),
      ...(payload.address !== undefined ? { address: payload.address } : {}),
      ...(payload.locationSource !== undefined ? { locationSource: payload.locationSource } : {}),
      ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
      ...(payload.internalNotes !== undefined ? { internalNotes: payload.internalNotes } : {}),
      ...(payload.duplicateOfId !== undefined ? { duplicateOfId: payload.duplicateOfId } : {}),
    },
    select: buildIncidentSelectForRole(requester.role),
  });
};

/**
 * Enforces controlled incident status workflow and records StatusHistory inside a transaction.
 */
export const updateIncidentStatus = async ({
  requester,
  incidentId,
  nextStatus,
  note,
  duplicateOfId,
}) => {
  if (requester.role === ROLES.CITIZEN) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE);
  }

  const incident = await assertIncidentAccess({ requester, incidentId });

  if (requester.role === ROLES.GROUND_TEAM) {
    const groundTeamAllowedTargets = [
      INCIDENT_STATUS.IN_PROGRESS,
      INCIDENT_STATUS.AWAITING_VERIFICATION,
    ];
    if (!groundTeamAllowedTargets.includes(nextStatus)) {
      throw ApiError.forbidden(
        'Ground Team can only transition incidents to IN_PROGRESS or AWAITING_VERIFICATION'
      );
    }
  }

  const allowedNext = INCIDENT_STATUS_TRANSITIONS[incident.status] || [];
  if (!allowedNext.includes(nextStatus)) {
    throw ApiError.badRequest(
      `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${incident.status} -> ${nextStatus}`
    );
  }

  let resolvedDuplicateId = incident.duplicateOfId;
  if (nextStatus === INCIDENT_STATUS.DUPLICATE) {
    resolvedDuplicateId = duplicateOfId ?? incident.duplicateOfId;
    if (!resolvedDuplicateId) {
      throw ApiError.badRequest(
        'duplicateOfId is required when marking an incident as DUPLICATE'
      );
    }
    if (resolvedDuplicateId === incidentId) {
      throw ApiError.badRequest('An incident cannot be marked as a duplicate of itself');
    }
    const target = await prisma.incident.findUnique({
      where: { id: resolvedDuplicateId },
      select: { id: true },
    });
    if (!target) {
      throw ApiError.notFound('Referenced original incident for duplicateOfId not found');
    }
  }

  return runTransaction(async (tx) => {
    const lockedIncident = await tx.incident.findUnique({
      where: { id: incidentId },
      select: { id: true, status: true, duplicateOfId: true },
    });
    if (!lockedIncident) {
      throw ApiError.notFound(API_MESSAGES.INCIDENT_NOT_FOUND);
    }

    const lockedAllowedNext = INCIDENT_STATUS_TRANSITIONS[lockedIncident.status] || [];
    if (!lockedAllowedNext.includes(nextStatus)) {
      throw ApiError.conflict(
        `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${lockedIncident.status} -> ${nextStatus}`
      );
    }

    const claim = await tx.incident.updateMany({
      where: { id: incidentId, status: lockedIncident.status },
      data: {
        status: nextStatus,
        ...(nextStatus === INCIDENT_STATUS.DUPLICATE
          ? { duplicateOfId: resolvedDuplicateId }
          : {}),
      },
    });
    if (claim.count === 0) {
      throw ApiError.conflict('Incident status changed concurrently; please retry');
    }

    const updated = await tx.incident.findUnique({
      where: { id: incidentId },
      select: buildIncidentSelectForRole(requester.role),
    });

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'INCIDENT',
        recordId: incidentId,
        oldStatus: lockedIncident.status,
        newStatus: nextStatus,
        changedBy: requester.id,
        note: note ?? null,
      },
    });

    if (
      [
        INCIDENT_STATUS.RESOLVED,
        INCIDENT_STATUS.CLOSED,
        INCIDENT_STATUS.REJECTED,
        INCIDENT_STATUS.DUPLICATE,
      ].includes(nextStatus)
    ) {
      await createNotification(
        {
          recipientId: incident.reporterId,
          title: `Incident #${incidentId} ${nextStatus.replace(/_/g, ' ')}`,
          message:
            note ||
            `Your water incident #${incidentId} status has been updated to ${nextStatus}.`,
          eventType: 'INCIDENT_STATUS_CHANGED',
          relatedRecordId: incidentId,
        },
        tx
      );
    }

    return updated;
  });
};

/**
 * Validates ownership/permissions, uploads media safely, and records metadata in MySQL.
 */
export const addIncidentMedia = async ({
  requester,
  incidentId,
  files,
  evidenceStage = 'REPORT',
}) => {
  await assertIncidentAccess({ requester, incidentId });

  if (!files || files.length === 0) {
    throw ApiError.badRequest(API_MESSAGES.MEDIA_FILE_REQUIRED);
  }

  // Validate all files up-front before uploading any
  for (const file of files) {
    validateMediaFile(file);
  }

  const uploadedAssets = [];
  try {
    for (const file of files) {
      const stored = await storeIncidentMediaFile(file);
      uploadedAssets.push(stored);
    }

    const mediaIds = await allocateSequenceIds(
      prisma,
      COUNTER_COLLECTIONS.INCIDENT_MEDIA,
      uploadedAssets.length
    );

    const createdMedia = await runTransaction(async (tx) => {
      const records = [];
      for (let i = 0; i < uploadedAssets.length; i += 1) {
        const asset = uploadedAssets[i];
        const mediaRow = await tx.incidentMedia.create({
          data: {
            id: mediaIds[i],
            incidentId,
            mediaUrl: asset.mediaUrl,
            publicId: asset.publicId,
            mediaType: asset.mediaType,
            mimeType: asset.mimeType,
            fileSizeBytes: asset.fileSizeBytes,
            evidenceStage,
            uploadedById: requester.id,
          },
          select: {
            id: true,
            incidentId: true,
            mediaUrl: true,
            mediaType: true,
            mimeType: true,
            fileSizeBytes: true,
            evidenceStage: true,
            uploadedById: true,
            createdAt: true,
          },
        });
        records.push(mediaRow);
      }
      return records;
    });

    return createdMedia;
  } catch (error) {
    for (const asset of uploadedAssets) {
      await deleteStoredAsset(asset.publicId, asset.mediaType);
    }
    throw error;
  }
};

const haversineKm = (lat1, lon1, lat2, lon2) => {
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
 * Retrieves sanitized public community incidents within a validated radius (km),
 * respecting role & locality restrictions without leaking reporter PII, internal notes, or private media.
 */
export const getNearbyPublicIncidents = async ({ requester, filters }) => {
  const {
    latitude,
    longitude,
    radiusKm = 5,
    category,
    status,
    localityId,
    startDate,
    endDate,
    limit = 20,
  } = filters;

  const where = {
    status: status || { notIn: [INCIDENT_STATUS.REJECTED, INCIDENT_STATUS.DUPLICATE] },
  };

  if (requester.role !== ROLES.ADMIN) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (localityId !== undefined && !permittedIds.includes(localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    if (permittedIds.length === 0) {
      return {
        center: { latitude, longitude },
        radiusKm,
        incidents: [],
      };
    }
    where.localityId = localityId ?? { in: permittedIds };
  } else if (localityId !== undefined) {
    where.localityId = localityId;
  }

  if (category) {
    where.category = category;
  }

  if (startDate || endDate) {
    where.createdAt = {
      ...(startDate ? { gte: new Date(startDate) } : {}),
      ...(endDate ? { lte: new Date(endDate) } : {}),
    };
  }

  // Fast SQL bounding-box filter before exact Haversine radius verification
  const latDelta = radiusKm / 111.0;
  const cosLat = Math.max(0.01, Math.abs(Math.cos((latitude * Math.PI) / 180)));
  const lngDelta = radiusKm / (111.32 * cosLat);

  where.latitude = {
    gte: toCoordinateFloat(Math.max(-90, latitude - latDelta)),
    lte: toCoordinateFloat(Math.min(90, latitude + latDelta)),
  };
  where.longitude = {
    gte: toCoordinateFloat(Math.max(-180, longitude - lngDelta)),
    lte: toCoordinateFloat(Math.min(180, longitude + lngDelta)),
  };

  const candidates = await prisma.incident.findMany({
    where,
    select: {
      id: true,
      localityId: true,
      locality: { select: { id: true, name: true } },
      category: true,
      priority: true,
      status: true,
      latitude: true,
      longitude: true,
      address: true,
      locationSource: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const incidents = candidates
    .map((inc) => ({
      ...inc,
      distanceKm: Number(
        haversineKm(latitude, longitude, Number(inc.latitude), Number(inc.longitude)).toFixed(3)
      ),
    }))
    .filter((inc) => inc.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);

  return {
    center: { latitude, longitude },
    radiusKm,
    count: incidents.length,
    incidents,
  };
};
