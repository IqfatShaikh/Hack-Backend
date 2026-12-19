import { prisma } from '../config/database.js';
import {
  BOOKING_STATUS,
  BOOKING_STATUS_LIST,
  TANKER_AVAILABILITY_LIST,
} from '../constants/tankers.js';
import {
  bucketCountByDate,
  computePeriodComparison,
  formatTimeSeriesChart,
  resolveTimeWindows,
} from './analytics.helpers.js';

/**
 * Computes water tanker fleet & booking analytics from TankerResource and TankerBooking.
 */
export const getTankerAnalytics = async ({ localityIds = null, filters = {} }) => {
  const hasExplicitRange = Boolean(filters.startDate || filters.endDate);
  const dateRange = hasExplicitRange
    ? resolveTimeWindows({
        period: 'CUSTOM',
        startDate: filters.startDate,
        endDate: filters.endDate,
      }).current
    : null;

  const resourceWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};

  const bookingWhere = { ...resourceWhere };
  if (filters.status) {
    bookingWhere.status = filters.status;
  }
  if (dateRange) {
    bookingWhere.createdAt = {
      gte: dateRange.start,
      lte: dateRange.end,
    };
  }

  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const deliveredTrendWhere = {
    ...resourceWhere,
    status: BOOKING_STATUS.DELIVERED,
    ...(dateRange
      ? { updatedAt: { gte: dateRange.start, lte: dateRange.end } }
      : {}),
  };

  const [
    resourceGroups,
    resourceCapacityAgg,
    totalBookings,
    bookingStatusGroups,
    bookingLocalityGroups,
    localities,
    requestedQtyAgg,
    deliveredRequestedQtyAgg,
    bookingsForTimeSeries,
    deliveriesForTimeSeries,
    recentBookings,
  ] = await Promise.all([
    prisma.tankerResource.groupBy({
      by: ['availabilityStatus'],
      where: resourceWhere,
      _count: { _all: true },
    }),
    prisma.tankerResource.aggregate({
      where: resourceWhere,
      _sum: { capacity: true },
      _count: { _all: true },
    }),
    prisma.tankerBooking.count({ where: bookingWhere }),
    prisma.tankerBooking.groupBy({
      by: ['status'],
      where: bookingWhere,
      _count: { _all: true },
    }),
    prisma.tankerBooking.groupBy({
      by: ['localityId'],
      where: bookingWhere,
      _count: { _all: true },
      _sum: { quantity: true },
    }),
    prisma.locality.findMany({
      where: localityIds ? { id: { in: localityIds } } : undefined,
      select: { id: true, name: true },
    }),
    prisma.tankerBooking.aggregate({
      where: bookingWhere,
      _sum: { quantity: true },
    }),
    prisma.tankerBooking.aggregate({
      where: {
        ...bookingWhere,
        status: BOOKING_STATUS.DELIVERED,
      },
      _sum: { quantity: true },
      _count: { _all: true },
    }),
    prisma.tankerBooking.findMany({
      where: bookingWhere,
      select: { createdAt: true },
    }),
    prisma.tankerBooking.findMany({
      where: deliveredTrendWhere,
      select: { updatedAt: true },
    }),
    prisma.tankerBooking.findMany({
      where: bookingWhere,
      select: {
        id: true,
        localityId: true,
        quantity: true,
        requestedDate: true,
        requestedTime: true,
        status: true,
        allocatedTankerId: true,
        createdAt: true,
        locality: { select: { id: true, name: true } },
        allocatedTanker: { select: { id: true, tankerName: true, tankerType: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
  ]);

  const bookingsOverTimeRows = bucketCountByDate(bookingsForTimeSeries, 'createdAt');
  const deliveriesOverTimeRows = bucketCountByDate(deliveriesForTimeSeries, 'updatedAt');

  const resourcesByStatus = Object.fromEntries(
    TANKER_AVAILABILITY_LIST.map((s) => [s, 0])
  );
  for (const row of resourceGroups) {
    resourcesByStatus[row.availabilityStatus] = row._count._all;
  }

  const bookingsByStatus = Object.fromEntries(BOOKING_STATUS_LIST.map((s) => [s, 0]));
  for (const row of bookingStatusGroups) {
    bookingsByStatus[row.status] = row._count._all;
  }

  const localityMap = new Map(localities.map((l) => [l.id, l.name]));
  const bookingsByLocality = bookingLocalityGroups.map((row) => ({
    localityId: row.localityId,
    localityName: localityMap.get(row.localityId) || `Locality #${row.localityId}`,
    count: row._count._all,
    requestedQuantityLiters: Number(row._sum.quantity || 0),
  }));

  return {
    resources: {
      totalTankerResources: resourceCapacityAgg._count._all,
      availableTankers: resourcesByStatus.AVAILABLE,
      dispatchedTankers: resourcesByStatus.DISPATCHED,
      maintenanceTankers: resourcesByStatus.MAINTENANCE,
      inactiveTankers: resourcesByStatus.INACTIVE,
      totalFleetCapacityLiters: Number(resourceCapacityAgg._sum.capacity || 0),
    },
    bookings: {
      totalBookings,
      pendingBookings: bookingsByStatus.PENDING,
      approvedBookings: bookingsByStatus.APPROVED,
      dispatchedBookings: bookingsByStatus.DISPATCHED,
      deliveredBookings: bookingsByStatus.DELIVERED,
      cancelledBookings: bookingsByStatus.CANCELLED,
      rejectedBookings: bookingsByStatus.REJECTED,
      totalRequestedQuantityLiters: Number(requestedQtyAgg._sum.quantity || 0),
      deliveredBookingsRequestedQuantityLiters: Number(
        deliveredRequestedQtyAgg._sum.quantity || 0
      ),
      actualDeliveredQuantity: {
        available: false,
        reason:
          'TankerBooking stores requested quantity; actual delivered volume is recorded as text remarks in StatusHistory rather than a dedicated numeric column.',
      },
    },
    distributions: {
      resourcesByStatus,
      bookingsByStatus,
      bookingsByLocality,
    },
    charts: {
      bookingsOverTime: formatTimeSeriesChart(bookingsOverTimeRows, 'Tanker Bookings'),
      deliveriesOverTime: formatTimeSeriesChart(deliveriesOverTimeRows, 'Delivered Bookings'),
    },
    recentBookings,
    pagination: {
      page,
      limit,
      total: totalBookings,
      totalPages: totalBookings === 0 ? 0 : Math.ceil(totalBookings / limit),
    },
  };
};

/**
 * Period-over-period tanker booking comparison (current vs previous UTC window).
 */
export const getTankerPeriodComparison = async ({ localityIds = null, windows }) => {
  const baseWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};

  const [currBookings, prevBookings, currDelivered, prevDelivered] = await Promise.all([
    prisma.tankerBooking.count({
      where: {
        ...baseWhere,
        createdAt: { gte: windows.current.start, lte: windows.current.end },
      },
    }),
    prisma.tankerBooking.count({
      where: {
        ...baseWhere,
        createdAt: { gte: windows.previous.start, lte: windows.previous.end },
      },
    }),
    prisma.tankerBooking.count({
      where: {
        ...baseWhere,
        status: BOOKING_STATUS.DELIVERED,
        updatedAt: { gte: windows.current.start, lte: windows.current.end },
      },
    }),
    prisma.tankerBooking.count({
      where: {
        ...baseWhere,
        status: BOOKING_STATUS.DELIVERED,
        updatedAt: { gte: windows.previous.start, lte: windows.previous.end },
      },
    }),
  ]);

  return {
    bookingsCreated: computePeriodComparison(currBookings, prevBookings),
    bookingsDelivered: computePeriodComparison(currDelivered, prevDelivered),
  };
};
