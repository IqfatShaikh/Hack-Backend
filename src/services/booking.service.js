import { prisma, runTransaction } from '../config/database.js';
import {
  ACTIVE_BOOKING_STATUSES,
  BOOKING_STATUS,
  BOOKING_STATUS_TRANSITIONS,
  TANKER_AVAILABILITY,
  TERMINAL_BOOKING_STATUSES,
} from '../constants/tankers.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import { toCoordinateFloat, toQuantityFloat } from '../utils/numericPrecision.js';
import { createBulkNotifications, createNotification } from './notification.service.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const parseDateToDb = (dateStr) => new Date(`${dateStr}T00:00:00.000Z`);

const parseTimeToDb = (timeStr) => {
  const normalized = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
  return new Date(`1970-01-01T${normalized}.000Z`);
};

const formatBooking = (booking) => {
  if (!booking) {
    return booking;
  }
  const hasCoordinates =
    booking.latitude !== undefined && booking.longitude !== undefined
      ? Number(booking.latitude) !== 0 || Number(booking.longitude) !== 0
      : undefined;

  return {
    ...booking,
    bookingReference: `AQX-BK-${String(booking.id).padStart(6, '0')}`,
    ...(hasCoordinates !== undefined ? { hasCoordinates } : {}),
  };
};

/**
 * Reads the current TankerBooking snapshot inside a MongoDB transaction.
 * Concurrent mutations are serialized via conditional `updateMany` compare-and-set
 * and MongoDB multi-document transaction write-conflict retries.
 */
const fetchBookingSnapshot = async (tx, bookingId) => {
  return tx.tankerBooking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      status: true,
      quantity: true,
      allocatedTankerId: true,
      assignedGroundTeamId: true,
    },
  });
};

const buildBookingSelectForRole = (role) => ({
  id: true,
  citizenId: true,
  localityId: true,
  deliveryAddress: true,
  latitude: true,
  longitude: true,
  requestedDate: true,
  requestedTime: true,
  quantity: true,
  reason: true,
  status: true,
  allocatedTankerId: true,
  assignedGroundTeamId: true,
  createdAt: true,
  updatedAt: true,
  locality: {
    select: {
      id: true,
      name: true,
      localityHeadId: true,
    },
  },
  citizen: {
    select: {
      id: true,
      name: true,
      ...(role !== ROLES.CITIZEN ? { phone: true, email: true } : {}),
    },
  },
  allocatedTanker: {
    select: {
      id: true,
      tankerName: true,
      capacity: true,
      tankerType: true,
      availabilityStatus: true,
      localityId: true,
    },
  },
  assignedGroundTeam: {
    select: {
      id: true,
      name: true,
      ...(role === ROLES.ADMIN || role === ROLES.LOCALITY_HEAD
        ? { phone: true, email: true }
        : {}),
    },
  },
});

/**
 * Verifies role-scoped read access for a specific booking.
 */
export const assertBookingReadAccess = async ({ requester, bookingId }) => {
  const booking = await prisma.tankerBooking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      citizenId: true,
      localityId: true,
      status: true,
      quantity: true,
      allocatedTankerId: true,
      assignedGroundTeamId: true,
      allocatedTanker: {
        select: {
          id: true,
          tankerName: true,
          capacity: true,
          localityId: true,
          availabilityStatus: true,
        },
      },
      locality: {
        select: {
          id: true,
          name: true,
          localityHeadId: true,
        },
      },
    },
  });

  if (!booking) {
    throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
  }

  if (requester.role === ROLES.ADMIN) {
    return booking;
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(booking.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    return booking;
  }

  if (requester.role === ROLES.GROUND_TEAM) {
    if (booking.assignedGroundTeamId !== requester.id) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_BOOKING_ACCESS);
    }
    return booking;
  }

  // CITIZEN: strictly own bookings
  if (booking.citizenId !== requester.id) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_BOOKING_ACCESS);
  }

  return booking;
};

/**
 * Releases an allocated tanker back to AVAILABLE inside a transaction
 * ONLY if no other active booking still holds it.
 */
const releaseTankerIfUnused = async (tx, tankerId, excludeBookingId, changedBy, reasonNote) => {
  if (!tankerId) {
    return;
  }

  const otherActive = await tx.tankerBooking.findFirst({
    where: {
      allocatedTankerId: tankerId,
      id: { not: excludeBookingId },
      status: { in: ACTIVE_BOOKING_STATUSES },
    },
    select: { id: true },
  });

  if (otherActive) {
    return;
  }

  const tanker = await tx.tankerResource.findUnique({
    where: { id: tankerId },
    select: { id: true, availabilityStatus: true },
  });

  if (tanker && tanker.availabilityStatus === TANKER_AVAILABILITY.DISPATCHED) {
    await tx.tankerResource.update({
      where: { id: tankerId },
      data: { availabilityStatus: TANKER_AVAILABILITY.AVAILABLE },
    });

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_RESOURCE',
        recordId: tankerId,
        oldStatus: TANKER_AVAILABILITY.DISPATCHED,
        newStatus: TANKER_AVAILABILITY.AVAILABLE,
        changedBy,
        note: reasonNote,
      },
    });
  }
};

/**
 * Citizen (or Admin on test) creates a water tanker booking request in PENDING status.
 */
export const createBooking = async ({ requester, payload }) => {
  const targetLocalityId = payload.localityId ?? requester.localityId;

  if (!targetLocalityId) {
    throw ApiError.badRequest(
      'localityId is required when your profile is not linked to a locality'
    );
  }

  if (
    requester.role === ROLES.CITIZEN &&
    requester.localityId &&
    payload.localityId &&
    payload.localityId !== requester.localityId
  ) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
  }

  const locality = await prisma.locality.findUnique({
    where: { id: targetLocalityId },
    select: { id: true, name: true, localityHeadId: true },
  });

  if (!locality) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  const lat = payload.latitude !== undefined ? payload.latitude : 0;
  const lng = payload.longitude !== undefined ? payload.longitude : 0;

  const requestedDateDb = parseDateToDb(payload.requestedDate);
  const requestedTimeDb = parseTimeToDb(payload.requestedTime);

  return runTransaction(async (tx) => {
    // Serialize concurrent booking submissions per citizen under MongoDB snapshot isolation
    await tx.user.update({
      where: { id: requester.id },
      data: { updatedAt: new Date() },
      select: { id: true },
    });

    const duplicateActiveBooking = await tx.tankerBooking.findFirst({
      where: {
        citizenId: requester.id,
        localityId: locality.id,
        requestedDate: requestedDateDb,
        requestedTime: requestedTimeDb,
        deliveryAddress: payload.deliveryAddress,
        status: { in: [BOOKING_STATUS.PENDING, ...ACTIVE_BOOKING_STATUSES] },
      },
      select: { id: true },
    });

    if (duplicateActiveBooking) {
      throw ApiError.conflict(
        'An active tanker booking already exists for this delivery slot and address'
      );
    }

    const bookingId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.TANKER_BOOKINGS);
    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);

    const booking = await tx.tankerBooking.create({
      data: {
        id: bookingId,
        citizenId: requester.id,
        localityId: locality.id,
        deliveryAddress: payload.deliveryAddress,
        latitude: toCoordinateFloat(lat),
        longitude: toCoordinateFloat(lng),
        requestedDate: requestedDateDb,
        requestedTime: requestedTimeDb,
        quantity: toQuantityFloat(payload.quantity),
        reason: payload.reason,
        status: BOOKING_STATUS.PENDING,
        allocatedTankerId: null,
        assignedGroundTeamId: null,
      },
      select: buildBookingSelectForRole(requester.role),
    });

    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_BOOKING',
        recordId: booking.id,
        oldStatus: null,
        newStatus: BOOKING_STATUS.PENDING,
        changedBy: requester.id,
        note: `Tanker booking requested (${payload.quantity}L ${payload.tankerType}). Reason: ${payload.reason}`,
      },
    });

    if (locality.localityHeadId && locality.localityHeadId !== requester.id) {
      await createNotification(
        {
          recipientId: locality.localityHeadId,
          title: `New Tanker Booking Request (#${booking.id})`,
          message: `Citizen requested ${payload.quantity}L (${payload.tankerType}) tanker in ${locality.name} for ${payload.requestedDate}.`,
          eventType: 'TANKER_BOOKED',
          relatedRecordId: booking.id,
        },
        tx
      );
    }

    return formatBooking(booking);
  });
};

/**
 * Lists bookings strictly scoped by role and query filters.
 */
export const listBookings = async ({ requester, filters }) => {
  const where = {};

  if (filters.status) {
    where.status = filters.status;
  }
  if (filters.requestedDate) {
    where.requestedDate = parseDateToDb(filters.requestedDate);
  }
  if (filters.search) {
    where.OR = [
      { deliveryAddress: { contains: filters.search, mode: 'insensitive' } },
      { reason: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  if (requester.role === ROLES.CITIZEN) {
    where.citizenId = requester.id;
    if (filters.localityId && filters.localityId !== requester.localityId) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  } else if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (filters.localityId && !permittedIds.includes(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    where.localityId = filters.localityId
      ? filters.localityId
      : { in: permittedIds };
  } else if (requester.role === ROLES.GROUND_TEAM) {
    where.assignedGroundTeamId = requester.id;
  } else if (filters.localityId) {
    where.localityId = filters.localityId;
  }

  const bookings = await prisma.tankerBooking.findMany({
    where,
    select: buildBookingSelectForRole(requester.role),
    orderBy: { createdAt: 'desc' },
  });

  return bookings.map(formatBooking);
};

/**
 * Fetches full booking details including ordered StatusHistory.
 */
export const getBookingById = async ({ requester, bookingId }) => {
  await assertBookingReadAccess({ requester, bookingId });

  const [booking, history] = await Promise.all([
    prisma.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    }),
    prisma.statusHistory.findMany({
      where: {
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
      },
      include: {
        changer: {
          select: { id: true, name: true, role: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  return {
    ...formatBooking(booking),
    statusHistory: history,
  };
};

/**
 * Updates permitted booking fields while still PENDING.
 */
export const updateBookingDetails = async ({ requester, bookingId, payload }) => {
  const existing = await assertBookingReadAccess({ requester, bookingId });

  if (requester.role === ROLES.GROUND_TEAM) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE);
  }

  if (existing.status !== BOOKING_STATUS.PENDING) {
    throw ApiError.badRequest(
      'Booking details can only be updated while in PENDING status'
    );
  }

  const updated = await prisma.tankerBooking.update({
    where: { id: bookingId },
    data: {
      ...(payload.deliveryAddress !== undefined
        ? { deliveryAddress: payload.deliveryAddress }
        : {}),
      ...(payload.latitude !== undefined
        ? { latitude: toCoordinateFloat(payload.latitude) }
        : {}),
      ...(payload.longitude !== undefined
        ? { longitude: toCoordinateFloat(payload.longitude) }
        : {}),
      ...(payload.requestedDate !== undefined
        ? { requestedDate: parseDateToDb(payload.requestedDate) }
        : {}),
      ...(payload.requestedTime !== undefined
        ? { requestedTime: parseTimeToDb(payload.requestedTime) }
        : {}),
      ...(payload.quantity !== undefined
        ? { quantity: toQuantityFloat(payload.quantity) }
        : {}),
      ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
    },
    select: buildBookingSelectForRole(requester.role),
  });

  return formatBooking(updated);
};

/**
 * Locality Head (own locality) or Admin approves a PENDING booking.
 */
export const approveBooking = async ({ requester, bookingId, note }) => {
  const booking = await assertBookingReadAccess({ requester, bookingId });

  if (
    !BOOKING_STATUS_TRANSITIONS[booking.status].includes(BOOKING_STATUS.APPROVED)
  ) {
    throw ApiError.badRequest(
      `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${booking.status} -> ${BOOKING_STATUS.APPROVED}`
    );
  }

  return runTransaction(async (tx) => {
    const locked = await fetchBookingSnapshot(tx, bookingId);
    if (!locked) {
      throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
    }
    if (
      !BOOKING_STATUS_TRANSITIONS[locked.status].includes(BOOKING_STATUS.APPROVED)
    ) {
      throw ApiError.conflict(
        `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${locked.status} -> ${BOOKING_STATUS.APPROVED}`
      );
    }

    const claim = await tx.tankerBooking.updateMany({
      where: { id: bookingId, status: locked.status },
      data: { status: BOOKING_STATUS.APPROVED },
    });
    if (claim.count === 0) {
      throw ApiError.conflict('Booking status changed concurrently; please retry');
    }

    const updated = await tx.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    });

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
        oldStatus: locked.status,
        newStatus: BOOKING_STATUS.APPROVED,
        changedBy: requester.id,
        note: note || 'Booking approved.',
      },
    });

    await createNotification(
      {
        recipientId: booking.citizenId,
        title: `Tanker Booking #${bookingId} Approved`,
        message: `Your water tanker booking #${bookingId} has been approved and is awaiting tanker allocation.`,
        eventType: 'TANKER_BOOKED',
        relatedRecordId: bookingId,
      },
      tx
    );

    return formatBooking(updated);
  });
};

/**
 * Locality Head (own locality) or Admin rejects a PENDING booking with a reason.
 * Does not reserve any tanker.
 */
export const rejectBooking = async ({ requester, bookingId, reason }) => {
  const booking = await assertBookingReadAccess({ requester, bookingId });

  if (
    !BOOKING_STATUS_TRANSITIONS[booking.status].includes(BOOKING_STATUS.REJECTED)
  ) {
    throw ApiError.badRequest(
      `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${booking.status} -> ${BOOKING_STATUS.REJECTED}`
    );
  }

  return runTransaction(async (tx) => {
    const locked = await fetchBookingSnapshot(tx, bookingId);
    if (!locked) {
      throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
    }
    if (
      !BOOKING_STATUS_TRANSITIONS[locked.status].includes(BOOKING_STATUS.REJECTED)
    ) {
      throw ApiError.conflict(
        `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${locked.status} -> ${BOOKING_STATUS.REJECTED}`
      );
    }

    const claim = await tx.tankerBooking.updateMany({
      where: { id: bookingId, status: locked.status },
      data: {
        status: BOOKING_STATUS.REJECTED,
        allocatedTankerId: null,
        assignedGroundTeamId: null,
      },
    });
    if (claim.count === 0) {
      throw ApiError.conflict('Booking status changed concurrently; please retry');
    }

    const updated = await tx.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    });

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
        oldStatus: locked.status,
        newStatus: BOOKING_STATUS.REJECTED,
        changedBy: requester.id,
        note: `Rejected: ${reason}`,
      },
    });

    await createNotification(
      {
        recipientId: booking.citizenId,
        title: `Tanker Booking #${bookingId} Rejected`,
        message: `Your water tanker booking #${bookingId} was rejected. Reason: ${reason}`,
        eventType: 'SYSTEM',
        relatedRecordId: bookingId,
      },
      tx
    );

    return formatBooking(updated);
  });
};

/**
 * Locality Head (own locality) or Admin allocates an available tanker and optionally assigns Ground Team.
 */
export const assignTankerAndTeam = async ({
  requester,
  bookingId,
  tankerId,
  groundTeamId,
  note,
}) => {
  const booking = await assertBookingReadAccess({ requester, bookingId });

  if (booking.status !== BOOKING_STATUS.APPROVED) {
    throw ApiError.badRequest(
      `Booking must be in APPROVED status before tanker allocation (current: ${booking.status})`
    );
  }

  if (booking.allocatedTankerId !== null) {
    throw ApiError.conflict(API_MESSAGES.TANKER_ALREADY_ALLOCATED);
  }

  const tanker = await prisma.tankerResource.findUnique({
    where: { id: tankerId },
    select: {
      id: true,
      tankerName: true,
      capacity: true,
      tankerType: true,
      localityId: true,
      availabilityStatus: true,
    },
  });

  if (!tanker) {
    throw ApiError.notFound(API_MESSAGES.TANKER_NOT_FOUND);
  }

  if (tanker.localityId !== booking.localityId) {
    throw ApiError.forbidden(API_MESSAGES.TANKER_LOCALITY_MISMATCH);
  }

  if (tanker.availabilityStatus !== TANKER_AVAILABILITY.AVAILABLE) {
    throw ApiError.conflict(API_MESSAGES.TANKER_NOT_AVAILABLE);
  }

  if (Number(booking.quantity) > Number(tanker.capacity)) {
    throw ApiError.badRequest(API_MESSAGES.TANKER_CAPACITY_EXCEEDED);
  }

  let groundTeamUser = null;
  if (groundTeamId) {
    groundTeamUser = await prisma.user.findUnique({
      where: { id: groundTeamId },
      select: {
        id: true,
        name: true,
        role: true,
        localityId: true,
        isActive: true,
      },
    });

    if (!groundTeamUser) {
      throw ApiError.notFound('Target ground team member not found');
    }
    if (!groundTeamUser.isActive) {
      throw ApiError.badRequest('Cannot assign an inactive ground team member');
    }
    if (groundTeamUser.role !== ROLES.GROUND_TEAM) {
      throw ApiError.badRequest('Assigned user must hold the GROUND_TEAM role');
    }
    if (groundTeamUser.localityId !== booking.localityId) {
      throw ApiError.badRequest(
        'Ground team member must belong to the same locality as the booking'
      );
    }
  }

  return runTransaction(async (tx) => {
    const locked = await fetchBookingSnapshot(tx, bookingId);
    if (!locked) {
      throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
    }
    if (locked.status !== BOOKING_STATUS.APPROVED) {
      throw ApiError.conflict(
        `Booking must be in APPROVED status before tanker allocation (current: ${locked.status})`
      );
    }
    if (locked.allocatedTankerId !== null) {
      throw ApiError.conflict(API_MESSAGES.TANKER_ALREADY_ALLOCATED);
    }

    // Check overlapping active bookings for this tanker inside transaction
    const overlapping = await tx.tankerBooking.findFirst({
      where: {
        allocatedTankerId: tankerId,
        id: { not: bookingId },
        status: { in: ACTIVE_BOOKING_STATUSES },
      },
      select: { id: true },
    });

    if (overlapping) {
      throw ApiError.conflict(API_MESSAGES.TANKER_OVERLAPPING_BOOKING);
    }

    // Atomic conditional update to prevent concurrent double-allocation
    const claimed = await tx.tankerResource.updateMany({
      where: {
        id: tankerId,
        availabilityStatus: TANKER_AVAILABILITY.AVAILABLE,
      },
      data: {
        availabilityStatus: TANKER_AVAILABILITY.DISPATCHED,
      },
    });

    if (claimed.count === 0) {
      throw ApiError.conflict(API_MESSAGES.TANKER_OVERLAPPING_BOOKING);
    }

    const bookingClaim = await tx.tankerBooking.updateMany({
      where: {
        id: bookingId,
        status: BOOKING_STATUS.APPROVED,
        allocatedTankerId: null,
      },
      data: {
        allocatedTankerId: tankerId,
        ...(groundTeamId ? { assignedGroundTeamId: groundTeamId } : {}),
      },
    });

    if (bookingClaim.count === 0) {
      throw ApiError.conflict(API_MESSAGES.TANKER_ALREADY_ALLOCATED);
    }

    const updated = await tx.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    });

    const resHistId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: resHistId,
        recordType: 'TANKER_RESOURCE',
        recordId: tankerId,
        oldStatus: TANKER_AVAILABILITY.AVAILABLE,
        newStatus: TANKER_AVAILABILITY.DISPATCHED,
        changedBy: requester.id,
        note: `Allocated to booking #${bookingId}.`,
      },
    });

    const bookHistId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: bookHistId,
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
        oldStatus: BOOKING_STATUS.APPROVED,
        newStatus: BOOKING_STATUS.APPROVED,
        changedBy: requester.id,
        note:
          note ||
          `Allocated tanker ${tanker.tankerName}${
            groundTeamUser ? ` and assigned ground team ${groundTeamUser.name}` : ''
          }.`,
      },
    });

    await createNotification(
      {
        recipientId: booking.citizenId,
        title: `Tanker Allocated to Booking #${bookingId}`,
        message: `Tanker ${tanker.tankerName} (${tanker.capacity}L) has been allocated for your booking #${bookingId}.`,
        eventType: 'TANKER_DISPATCHED',
        relatedRecordId: bookingId,
      },
      tx
    );

    if (groundTeamUser) {
      await createNotification(
        {
          recipientId: groundTeamUser.id,
          title: `New Tanker Delivery Assignment (#${bookingId})`,
          message: `You have been assigned to deliver tanker ${tanker.tankerName} for booking #${bookingId}.`,
          eventType: 'TANKER_DISPATCHED',
          relatedRecordId: bookingId,
        },
        tx
      );
    }

    return formatBooking(updated);
  });
};

/**
 * Locality Head, Admin, or assigned Ground Team marks an APPROVED booking as DISPATCHED.
 */
export const dispatchBooking = async ({ requester, bookingId, note }) => {
  const booking = await assertBookingReadAccess({ requester, bookingId });

  if (
    !BOOKING_STATUS_TRANSITIONS[booking.status].includes(BOOKING_STATUS.DISPATCHED)
  ) {
    throw ApiError.badRequest(
      `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${booking.status} -> ${BOOKING_STATUS.DISPATCHED}`
    );
  }

  if (!booking.allocatedTankerId) {
    throw ApiError.badRequest(
      'Cannot dispatch booking before a tanker is allocated'
    );
  }

  return runTransaction(async (tx) => {
    const locked = await fetchBookingSnapshot(tx, bookingId);
    if (!locked) {
      throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
    }
    if (
      !BOOKING_STATUS_TRANSITIONS[locked.status].includes(BOOKING_STATUS.DISPATCHED)
    ) {
      throw ApiError.conflict(
        `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${locked.status} -> ${BOOKING_STATUS.DISPATCHED}`
      );
    }
    if (!locked.allocatedTankerId) {
      throw ApiError.badRequest('Cannot dispatch booking before a tanker is allocated');
    }

    const claim = await tx.tankerBooking.updateMany({
      where: { id: bookingId, status: locked.status },
      data: { status: BOOKING_STATUS.DISPATCHED },
    });
    if (claim.count === 0) {
      throw ApiError.conflict('Booking status changed concurrently; please retry');
    }

    const updated = await tx.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    });

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
        oldStatus: locked.status,
        newStatus: BOOKING_STATUS.DISPATCHED,
        changedBy: requester.id,
        note: note || `Tanker ${booking.allocatedTanker.tankerName} dispatched for delivery.`,
      },
    });

    await createNotification(
      {
        recipientId: booking.citizenId,
        title: `Water Tanker Dispatched (#${bookingId})`,
        message: `Tanker ${booking.allocatedTanker.tankerName} is on the way for booking #${bookingId}.`,
        eventType: 'TANKER_DISPATCHED',
        relatedRecordId: bookingId,
      },
      tx
    );

    return formatBooking(updated);
  });
};

/**
 * Assigned Ground Team member confirms delivery with actual delivered quantity & remarks.
 * Transitions DISPATCHED -> DELIVERED and releases tanker availability if unused elsewhere.
 */
export const confirmDelivery = async ({
  requester,
  bookingId,
  deliveredQuantity,
  remarks,
}) => {
  if (requester.role !== ROLES.GROUND_TEAM) {
    throw ApiError.forbidden(
      'Only the assigned Ground Team member can confirm tanker delivery'
    );
  }

  const booking = await assertBookingReadAccess({ requester, bookingId });

  if (
    !BOOKING_STATUS_TRANSITIONS[booking.status].includes(BOOKING_STATUS.DELIVERED)
  ) {
    throw ApiError.badRequest(
      `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${booking.status} -> ${BOOKING_STATUS.DELIVERED}`
    );
  }

  if (deliveredQuantity > Number(booking.quantity)) {
    throw ApiError.badRequest(
      'Delivered quantity cannot exceed requested booking quantity'
    );
  }

  if (
    booking.allocatedTanker &&
    deliveredQuantity > Number(booking.allocatedTanker.capacity)
  ) {
    throw ApiError.badRequest(
      'Delivered quantity cannot exceed allocated tanker capacity'
    );
  }

  return runTransaction(async (tx) => {
    const locked = await fetchBookingSnapshot(tx, bookingId);
    if (!locked) {
      throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
    }
    if (
      !BOOKING_STATUS_TRANSITIONS[locked.status].includes(BOOKING_STATUS.DELIVERED)
    ) {
      throw ApiError.conflict(
        `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${locked.status} -> ${BOOKING_STATUS.DELIVERED}`
      );
    }

    const claim = await tx.tankerBooking.updateMany({
      where: { id: bookingId, status: locked.status },
      data: { status: BOOKING_STATUS.DELIVERED },
    });
    if (claim.count === 0) {
      throw ApiError.conflict('Booking status changed concurrently; please retry');
    }

    const updated = await tx.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    });

    await releaseTankerIfUnused(
      tx,
      locked.allocatedTankerId,
      bookingId,
      requester.id,
      `Released after delivery completion of booking #${bookingId}.`
    );

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
        oldStatus: locked.status,
        newStatus: BOOKING_STATUS.DELIVERED,
        changedBy: requester.id,
        note: `Delivered ${deliveredQuantity.toFixed(2)}L. Remarks: ${remarks}`,
      },
    });

    await createNotification(
      {
        recipientId: booking.citizenId,
        title: `Water Tanker Delivered (#${bookingId})`,
        message: `${deliveredQuantity.toFixed(2)}L delivered for booking #${bookingId}. Remarks: ${remarks}`,
        eventType: 'TANKER_DELIVERED',
        relatedRecordId: bookingId,
      },
      tx
    );

    if (booking.locality?.localityHeadId) {
      await createNotification(
        {
          recipientId: booking.locality.localityHeadId,
          title: `Tanker Delivery Completed (#${bookingId})`,
          message: `Ground team confirmed ${deliveredQuantity.toFixed(2)}L delivered for booking #${bookingId}.`,
          eventType: 'TANKER_DELIVERED',
          relatedRecordId: bookingId,
        },
        tx
      );
    }

    return {
      booking: formatBooking(updated),
      deliveryConfirmation: {
        deliveredQuantity,
        remarks,
        confirmedById: requester.id,
        confirmedAt: new Date().toISOString(),
      },
    };
  });
};

/**
 * Cancels an eligible booking according to role/status rules and releases the allocated tanker.
 */
export const cancelBooking = async ({ requester, bookingId, reason }) => {
  const booking = await assertBookingReadAccess({ requester, bookingId });

  if (TERMINAL_BOOKING_STATUSES.includes(booking.status)) {
    throw ApiError.badRequest(
      `Cannot cancel a booking already in ${booking.status} status`
    );
  }

  if (requester.role === ROLES.GROUND_TEAM) {
    throw ApiError.forbidden('Ground Team members cannot cancel bookings');
  }

  if (
    booking.status === BOOKING_STATUS.DISPATCHED &&
    requester.role !== ROLES.ADMIN
  ) {
    throw ApiError.forbidden(
      'Only an Administrator can cancel an already dispatched booking'
    );
  }

  if (
    booking.status === BOOKING_STATUS.PENDING &&
    requester.role === ROLES.LOCALITY_HEAD
  ) {
    throw ApiError.forbidden(
      'Locality Heads should reject pending bookings instead of cancelling them'
    );
  }

  return runTransaction(async (tx) => {
    const locked = await fetchBookingSnapshot(tx, bookingId);
    if (!locked) {
      throw ApiError.notFound(API_MESSAGES.BOOKING_NOT_FOUND);
    }
    if (TERMINAL_BOOKING_STATUSES.includes(locked.status)) {
      throw ApiError.conflict(
        `Cannot cancel a booking already in ${locked.status} status`
      );
    }
    if (
      locked.status === BOOKING_STATUS.DISPATCHED &&
      requester.role !== ROLES.ADMIN
    ) {
      throw ApiError.forbidden(
        'Only an Administrator can cancel an already dispatched booking'
      );
    }

    const claim = await tx.tankerBooking.updateMany({
      where: { id: bookingId, status: locked.status },
      data: {
        status: BOOKING_STATUS.CANCELLED,
        assignedGroundTeamId: null,
      },
    });
    if (claim.count === 0) {
      throw ApiError.conflict('Booking status changed concurrently; please retry');
    }

    const updated = await tx.tankerBooking.findUnique({
      where: { id: bookingId },
      select: buildBookingSelectForRole(requester.role),
    });

    await releaseTankerIfUnused(
      tx,
      locked.allocatedTankerId,
      bookingId,
      requester.id,
      `Released after cancellation of booking #${bookingId}.`
    );

    const historyId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.STATUS_HISTORY);
    await tx.statusHistory.create({
      data: {
        id: historyId,
        recordType: 'TANKER_BOOKING',
        recordId: bookingId,
        oldStatus: locked.status,
        newStatus: BOOKING_STATUS.CANCELLED,
        changedBy: requester.id,
        note: `Cancelled: ${reason}`,
      },
    });

    const recipientIds = new Set([booking.citizenId]);
    if (booking.locality?.localityHeadId) {
      recipientIds.add(booking.locality.localityHeadId);
    }
    if (locked.assignedGroundTeamId) {
      recipientIds.add(locked.assignedGroundTeamId);
    }
    recipientIds.delete(requester.id);

    await createBulkNotifications(
      {
        recipientIds: Array.from(recipientIds),
        title: `Tanker Booking #${bookingId} Cancelled`,
        message: `Booking #${bookingId} has been cancelled. Reason: ${reason}`,
        eventType: 'SYSTEM',
        relatedRecordId: bookingId,
      },
      tx
    );

    return formatBooking(updated);
  });
};

/**
 * Returns complete StatusHistory audit trail for an authorized booking.
 */
export const getBookingHistory = async ({ requester, bookingId }) => {
  await assertBookingReadAccess({ requester, bookingId });

  return prisma.statusHistory.findMany({
    where: {
      recordType: 'TANKER_BOOKING',
      recordId: bookingId,
    },
    include: {
      changer: {
        select: { id: true, name: true, role: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
};
