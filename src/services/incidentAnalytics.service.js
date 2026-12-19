import { prisma } from '../config/database.js';
import {
  INCIDENT_CATEGORIES,
  INCIDENT_STATUS,
  INCIDENT_STATUS_LIST,
  UNRESOLVED_INCIDENT_STATUSES,
} from '../constants/incidents.js';
import { ROLES } from '../constants/roles.js';
import {
  bucketCountByDate,
  computePeriodComparison,
  formatTimeSeriesChart,
  resolveTimeWindows,
  toUtcDateBucket,
} from './analytics.helpers.js';

const BACKLOG_STATUSES = [
  INCIDENT_STATUS.SUBMITTED,
  INCIDENT_STATUS.UNDER_REVIEW,
  INCIDENT_STATUS.ASSIGNED,
];

const buildIncidentWhere = ({ localityIds, filters, dateRange }) => {
  const where = {};

  if (localityIds) {
    where.localityId = localityIds.length > 0 ? { in: localityIds } : -1;
  }
  if (filters?.status) {
    where.status = filters.status;
  }
  if (filters?.incidentType) {
    where.category = filters.incidentType;
  }
  if (dateRange) {
    where.createdAt = {
      gte: dateRange.start,
      lte: dateRange.end,
    };
  }

  return where;
};

/**
 * Computes comprehensive incident analytics using database-level grouping and parameterized SQL.
 */
export const getIncidentAnalytics = async ({
  localityIds = null,
  filters = {},
  requesterRole = ROLES.ADMIN,
}) => {
  const hasExplicitRange = Boolean(filters.startDate || filters.endDate);
  const dateRange = hasExplicitRange
    ? resolveTimeWindows({
        period: 'CUSTOM',
        startDate: filters.startDate,
        endDate: filters.endDate,
      }).current
    : null;

  const where = buildIncidentWhere({ localityIds, filters, dateRange });
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const localityWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};

  const [
    totalIncidents,
    statusGroups,
    categoryGroups,
    localityGroups,
    localities,
    incidentsForTimeSeries,
    eligibleIncidentsForResolved,
    resolvedOrClosedIncidents,
    recentIncidents,
  ] = await Promise.all([
    prisma.incident.count({ where }),
    prisma.incident.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
    }),
    prisma.incident.groupBy({
      by: ['category'],
      where,
      _count: { _all: true },
    }),
    prisma.incident.groupBy({
      by: ['localityId'],
      where,
      _count: { _all: true },
    }),
    prisma.locality.findMany({
      where: localityIds ? { id: { in: localityIds } } : undefined,
      select: { id: true, name: true },
    }),
    prisma.incident.findMany({
      where,
      select: { createdAt: true },
    }),
    prisma.incident.findMany({
      where: {
        ...localityWhere,
        status: { notIn: [INCIDENT_STATUS.REJECTED, INCIDENT_STATUS.DUPLICATE] },
      },
      select: { id: true },
    }),
    prisma.incident.findMany({
      where: {
        ...localityWhere,
        status: { in: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] },
        ...(dateRange ? { createdAt: { gte: dateRange.start, lte: dateRange.end } } : {}),
      },
      select: { id: true, createdAt: true },
    }),
    prisma.incident.findMany({
      where,
      select: {
        id: true,
        category: true,
        priority: true,
        status: true,
        address: true,
        localityId: true,
        createdAt: true,
        updatedAt: true,
        locality: { select: { id: true, name: true } },
        ...(requesterRole === ROLES.ADMIN || requesterRole === ROLES.LOCALITY_HEAD
          ? { internalNotes: true }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
  ]);

  const reportedOverTimeRows = bucketCountByDate(incidentsForTimeSeries, 'createdAt');

  const eligibleIds = eligibleIncidentsForResolved.map((i) => i.id);
  const resolvedHistoryForChart =
    eligibleIds.length === 0
      ? []
      : await prisma.statusHistory.findMany({
          where: {
            recordType: 'INCIDENT',
            newStatus: INCIDENT_STATUS.RESOLVED,
            recordId: { in: eligibleIds },
            ...(dateRange
              ? { createdAt: { gte: dateRange.start, lte: dateRange.end } }
              : {}),
          },
          select: { recordId: true, createdAt: true },
        });

  const resolvedBucketSets = new Map();
  for (const sh of resolvedHistoryForChart) {
    const bucket = toUtcDateBucket(sh.createdAt);
    let set = resolvedBucketSets.get(bucket);
    if (!set) {
      set = new Set();
      resolvedBucketSets.set(bucket, set);
    }
    set.add(sh.recordId);
  }
  const resolvedOverTimeRows = Array.from(resolvedBucketSets.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([bucket, set]) => ({ bucket, count: set.size }));

  const resolvedIds = resolvedOrClosedIncidents.map((i) => i.id);
  const minResolvedHistory =
    resolvedIds.length === 0
      ? []
      : await prisma.statusHistory.findMany({
          where: {
            recordType: 'INCIDENT',
            newStatus: INCIDENT_STATUS.RESOLVED,
            recordId: { in: resolvedIds },
          },
          select: { recordId: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        });

  const earliestResolvedMap = new Map();
  for (const sh of minResolvedHistory) {
    if (!earliestResolvedMap.has(sh.recordId)) {
      earliestResolvedMap.set(sh.recordId, sh.createdAt);
    }
  }

  let resolvedSampleSize = 0;
  let totalResolutionSeconds = 0;
  for (const inc of resolvedOrClosedIncidents) {
    const resolvedAt = earliestResolvedMap.get(inc.id);
    if (!resolvedAt) continue;
    resolvedSampleSize += 1;
    totalResolutionSeconds += Math.trunc(
      (new Date(resolvedAt).getTime() - new Date(inc.createdAt).getTime()) / 1000
    );
  }
  const resolutionStatsRows = [
    {
      sampleSize: resolvedSampleSize,
      avgSeconds: resolvedSampleSize > 0 ? totalResolutionSeconds / resolvedSampleSize : null,
    },
  ];

  const byStatus = Object.fromEntries(INCIDENT_STATUS_LIST.map((s) => [s, 0]));
  for (const row of statusGroups) {
    byStatus[row.status] = row._count._all;
  }

  const byType = Object.fromEntries(INCIDENT_CATEGORIES.map((c) => [c, 0]));
  for (const row of categoryGroups) {
    byType[row.category] = row._count._all;
  }

  const localityMap = new Map(localities.map((l) => [l.id, l.name]));
  const byLocality = localityGroups.map((row) => ({
    localityId: row.localityId,
    localityName: localityMap.get(row.localityId) || `Locality #${row.localityId}`,
    count: row._count._all,
  }));

  const pendingIncidentCount = UNRESOLVED_INCIDENT_STATUSES.reduce(
    (sum, st) => sum + (byStatus[st] || 0),
    0
  );
  const incidentBacklog = BACKLOG_STATUSES.reduce(
    (sum, st) => sum + (byStatus[st] || 0),
    0
  );

  const repeatedCategories = [...categoryGroups]
    .sort((a, b) => b._count._all - a._count._all)
    .filter((row) => row._count._all > 0)
    .map((row) => ({ category: row.category, count: row._count._all }));

  const resStats = resolutionStatsRows[0] || { sampleSize: 0, avgSeconds: null };
  const sampleSize = Number(resStats.sampleSize || 0);
  const avgSeconds = resStats.avgSeconds != null ? Number(resStats.avgSeconds) : null;

  return {
    summary: {
      totalIncidents,
      submitted: byStatus.SUBMITTED,
      underReview: byStatus.UNDER_REVIEW,
      assigned: byStatus.ASSIGNED,
      inProgress: byStatus.IN_PROGRESS,
      awaitingVerification: byStatus.AWAITING_VERIFICATION,
      resolved: byStatus.RESOLVED,
      closed: byStatus.CLOSED,
      rejected: byStatus.REJECTED,
      duplicate: byStatus.DUPLICATE,
      pendingIncidentCount,
      incidentBacklog,
      pendingVerificationCount: byStatus.AWAITING_VERIFICATION,
    },
    resolutionMetrics: {
      averageResolutionSeconds: avgSeconds != null ? Number(avgSeconds.toFixed(2)) : null,
      averageResolutionHours: avgSeconds != null ? Number((avgSeconds / 3600).toFixed(2)) : null,
      sampleSize,
      methodology:
        'Measured in UTC from incidents.created_at to earliest status_history.created_at where new_status = RESOLVED (excludes REJECTED, DUPLICATE, and records without a RESOLVED transition).',
    },
    distributions: {
      byStatus,
      byType,
      byLocality,
      repeatedCategories,
    },
    charts: {
      reportedOverTime: formatTimeSeriesChart(reportedOverTimeRows, 'Reported Incidents'),
      resolvedOverTime: formatTimeSeriesChart(resolvedOverTimeRows, 'Resolved Incidents'),
    },
    recentIncidents,
    pagination: {
      page,
      limit,
      total: totalIncidents,
      totalPages: totalIncidents === 0 ? 0 : Math.ceil(totalIncidents / limit),
    },
  };
};

/**
 * Period-over-period incident comparison (current vs previous UTC window).
 */
export const getIncidentPeriodComparison = async ({ localityIds = null, windows }) => {
  const baseWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};

  const [currReported, prevReported, currResolved, prevResolved] = await Promise.all([
    prisma.incident.count({
      where: {
        ...baseWhere,
        createdAt: { gte: windows.current.start, lte: windows.current.end },
      },
    }),
    prisma.incident.count({
      where: {
        ...baseWhere,
        createdAt: { gte: windows.previous.start, lte: windows.previous.end },
      },
    }),
    prisma.incident.count({
      where: {
        ...baseWhere,
        status: { in: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] },
        updatedAt: { gte: windows.current.start, lte: windows.current.end },
      },
    }),
    prisma.incident.count({
      where: {
        ...baseWhere,
        status: { in: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] },
        updatedAt: { gte: windows.previous.start, lte: windows.previous.end },
      },
    }),
  ]);

  return {
    reported: computePeriodComparison(currReported, prevReported),
    resolvedOrClosed: computePeriodComparison(currResolved, prevResolved),
  };
};
