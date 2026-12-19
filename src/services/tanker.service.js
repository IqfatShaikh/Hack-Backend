import { prisma, runTransaction } from '../config/database.js';
import {
  ACTIVE_BOOKING_STATUSES,
  TANKER_AVAILABILITY,
} from '../constants/tankers.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import { toQuantityFloat } from '../utils/numericPrecision.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const TANKER_SELECT = {
  id: true,
  tankerName: true,
  capacity: true,
  tankerType: true,
  localityId: true,
  availabilityStatus: true,
  createdAt: true,
  updatedAt: true,
  locality: {
    select: {
      id: true,
      name: true,
    },
  },
  bookings: {
    where: {
      status: { in: ACTIVE_BOOKING_STATUSES },
    },
    select: {
      id: true,
      status: true,
      quantity: true,
      requestedDate: true,
      requestedTime: true,
      assignedGroundTeamId: true,
    },
  },
};

/**
 * Admin-only: registers a new water tanker resource.
 */
export const registerTanker = async ({ requester, payload }) => {
  const locality = await prisma.locality.findUnique({
    where: { id: payload.localityId },
    select: { id: true },
  });

  if (!locality) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  const existing = await prisma.tankerResource.findUnique({
    where: { tankerName: payload.tankerName },
    select: { id: true },
  });

  if (existing) {
    throw ApiError.conflict(API_MESSAGES.TANKER_NAME_EXISTS);
  }

  return runTransaction(async (tx) => {
    const tankerId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.TANKER_RESOURCES);
    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);

    const tanker = await tx.tankerResource.create({
      data: {
        id: tankerId,
        tankerName: payload.tankerName,
        capacity: toQuantityFloat(payload.capacity),
        tankerType: payload.tankerType,
        localityId: payload.localityId,
        availabilityStatus: payload.availabilityStatus,
      },
      select: TANKER_SELECT,
    });

    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_RESOURCE',
        recordId: tanker.id,
        oldStatus: null,
        newStatus: tanker.availabilityStatus,
        changedBy: requester.id,
        note: `Tanker ${tanker.tankerName} registered (${tanker.capacity}L ${tanker.tankerType}).`,
      },
    });

    return tanker;
  });
};

/**
 * Lists water tankers scoped by role (ADMIN: all, LOCALITY_HEAD: own locality only).
 */
export const listTankers = async ({ requester, filters }) => {
  const where = {};

  if (filters.tankerType) {
    where.tankerType = filters.tankerType;
  }
  if (filters.availabilityStatus) {
    where.availabilityStatus = filters.availabilityStatus;
  }
  if (filters.allocatedOnly) {
    where.bookings = {
      some: {
        status: { in: ACTIVE_BOOKING_STATUSES },
      },
    };
  }
  if (filters.search) {
    where.tankerName = { contains: filters.search, mode: 'insensitive' };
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

  return prisma.tankerResource.findMany({
    where,
    select: TANKER_SELECT,
    orderBy: { tankerName: 'asc' },
  });
};

/**
 * Checks currently available tankers (not in maintenance/inactive and no overlapping active bookings).
 */
export const checkTankerAvailability = async ({ requester, filters }) => {
  const where = {
    availabilityStatus: TANKER_AVAILABILITY.AVAILABLE,
    bookings: {
      none: {
        status: { in: ACTIVE_BOOKING_STATUSES },
      },
    },
  };

  if (filters.tankerType) {
    where.tankerType = filters.tankerType;
  }
  if (filters.minCapacity) {
    where.capacity = { gte: toQuantityFloat(filters.minCapacity) };
  }

  if (requester.role === ROLES.ADMIN) {
    if (filters.localityId) {
      where.localityId = filters.localityId;
    }
  } else {
    const permittedIds = getPermittedLocalityIds(requester);
    if (filters.localityId && !permittedIds.includes(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    where.localityId = filters.localityId
      ? filters.localityId
      : { in: permittedIds };
  }

  return prisma.tankerResource.findMany({
    where,
    select: {
      id: true,
      tankerName: true,
      capacity: true,
      tankerType: true,
      localityId: true,
      availabilityStatus: true,
      locality: {
        select: { id: true, name: true },
      },
    },
    orderBy: { capacity: 'asc' },
  });
};

/**
 * Retrieves detailed tanker information including booking history and status trail.
 */
export const getTankerById = async ({ requester, tankerId }) => {
  const tanker = await prisma.tankerResource.findUnique({
    where: { id: tankerId },
    select: {
      ...TANKER_SELECT,
      bookings: {
        select: {
          id: true,
          status: true,
          quantity: true,
          requestedDate: true,
          requestedTime: true,
          deliveryAddress: true,
          citizenId: true,
          assignedGroundTeamId: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      },
    },
  });

  if (!tanker) {
    throw ApiError.notFound(API_MESSAGES.TANKER_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(tanker.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  const statusHistory = await prisma.statusHistory.findMany({
    where: {
      recordType: 'TANKER_RESOURCE',
      recordId: tankerId,
    },
    include: {
      changer: {
        select: { id: true, name: true, role: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  return {
    ...tanker,
    statusHistory,
  };
};

/**
 * Admin-only: updates tanker details (name, capacity, type, locality).
 */
export const updateTanker = async ({ tankerId, payload }) => {
  const existing = await prisma.tankerResource.findUnique({
    where: { id: tankerId },
    include: {
      bookings: {
        where: { status: { in: ACTIVE_BOOKING_STATUSES } },
        select: { id: true, quantity: true },
      },
    },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.TANKER_NOT_FOUND);
  }

  if (payload.tankerName && payload.tankerName !== existing.tankerName) {
    const duplicate = await prisma.tankerResource.findUnique({
      where: { tankerName: payload.tankerName },
      select: { id: true },
    });
    if (duplicate) {
      throw ApiError.conflict(API_MESSAGES.TANKER_NAME_EXISTS);
    }
  }

  if (payload.localityId && payload.localityId !== existing.localityId) {
    if (existing.bookings.length > 0) {
      throw ApiError.conflict(API_MESSAGES.TANKER_IN_ACTIVE_USE);
    }
    const locality = await prisma.locality.findUnique({
      where: { id: payload.localityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
    }
  }

  if (payload.capacity !== undefined) {
    const exceedsActive = existing.bookings.some(
      (b) => Number(b.quantity) > payload.capacity
    );
    if (exceedsActive) {
      throw ApiError.conflict(
        'Cannot reduce capacity below the quantity of an active allocated booking'
      );
    }
  }

  return prisma.tankerResource.update({
    where: { id: tankerId },
    data: {
      ...(payload.tankerName !== undefined ? { tankerName: payload.tankerName } : {}),
      ...(payload.capacity !== undefined ? { capacity: toQuantityFloat(payload.capacity) } : {}),
      ...(payload.tankerType !== undefined ? { tankerType: payload.tankerType } : {}),
      ...(payload.localityId !== undefined ? { localityId: payload.localityId } : {}),
    },
    select: TANKER_SELECT,
  });
};

/**
 * Admin-only: updates tanker availability status and records StatusHistory.
 */
export const updateTankerStatus = async ({
  requester,
  tankerId,
  availabilityStatus,
  note,
}) => {
  const existing = await prisma.tankerResource.findUnique({
    where: { id: tankerId },
    include: {
      bookings: {
        where: { status: { in: ACTIVE_BOOKING_STATUSES } },
        select: { id: true },
      },
    },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.TANKER_NOT_FOUND);
  }

  if (
    existing.bookings.length > 0 &&
    availabilityStatus !== TANKER_AVAILABILITY.DISPATCHED
  ) {
    throw ApiError.conflict(API_MESSAGES.TANKER_IN_ACTIVE_USE);
  }

  return runTransaction(async (tx) => {
    const updated = await tx.tankerResource.update({
      where: { id: tankerId },
      data: { availabilityStatus },
      select: TANKER_SELECT,
    });

    if (existing.availabilityStatus !== availabilityStatus) {
      const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
      await tx.statusHistory.create({
        data: {
          id: historyId,
          recordType: 'TANKER_RESOURCE',
          recordId: tankerId,
          oldStatus: existing.availabilityStatus,
          newStatus: availabilityStatus,
          changedBy: requester.id,
          note: note ?? null,
        },
      });
    }

    return updated;
  });
};
