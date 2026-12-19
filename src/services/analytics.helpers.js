import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';

export const ANALYTICS_TIMEZONE = 'UTC';

/**
 * Extracts all locality IDs a user is authorized to access.
 */
export const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

/**
 * Enforces role-based locality scoping; never trusts client-supplied localityId without authorization.
 * Returns null for unrestricted Admin system-wide queries, or a validated array of permitted IDs.
 */
export const resolveAuthorizedLocalityIds = ({ requester, requestedLocalityId }) => {
  if (requester.role === ROLES.ADMIN) {
    return requestedLocalityId ? [requestedLocalityId] : null;
  }

  const permittedIds = getPermittedLocalityIds(requester);
  if (requestedLocalityId !== undefined) {
    if (!permittedIds.includes(requestedLocalityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    return [requestedLocalityId];
  }

  return permittedIds;
};

const toUtcDayStart = (dateInput) => {
  const d = new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
};

const toUtcDayEnd = (dateInput) => {
  const d = new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));
};

/**
 * Resolves current and previous UTC time windows for DAILY, WEEKLY, MONTHLY, or CUSTOM periods.
 */
export const resolveTimeWindows = ({ period = 'MONTHLY', startDate, endDate }) => {
  const now = new Date();

  if (startDate || endDate) {
    const end = endDate ? toUtcDayEnd(endDate) : toUtcDayEnd(now);
    const start = startDate
      ? toUtcDayStart(startDate)
      : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000 + 1);

    const spanMs = Math.max(end.getTime() - start.getTime() + 1, 86_400_000);
    const prevEnd = new Date(start.getTime() - 1);
    const prevStart = new Date(prevEnd.getTime() - spanMs + 1);

    return {
      period: 'CUSTOM',
      timezone: ANALYTICS_TIMEZONE,
      current: { start, end },
      previous: { start: prevStart, end: prevEnd },
    };
  }

  if (period === 'DAILY') {
    const start = toUtcDayStart(now);
    const end = toUtcDayEnd(now);
    const prevStart = new Date(start.getTime() - 86_400_000);
    const prevEnd = new Date(start.getTime() - 1);
    return {
      period: 'DAILY',
      timezone: ANALYTICS_TIMEZONE,
      current: { start, end },
      previous: { start: prevStart, end: prevEnd },
    };
  }

  if (period === 'WEEKLY') {
    const end = toUtcDayEnd(now);
    const todayStart = toUtcDayStart(now);
    const start = new Date(todayStart.getTime() - 6 * 86_400_000);
    const prevEnd = new Date(start.getTime() - 1);
    const prevStart = new Date(start.getTime() - 7 * 86_400_000);
    return {
      period: 'WEEKLY',
      timezone: ANALYTICS_TIMEZONE,
      current: { start, end },
      previous: { start: prevStart, end: prevEnd },
    };
  }

  // Default: MONTHLY (UTC calendar month vs previous UTC calendar month)
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = toUtcDayEnd(now);
  const prevStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0, 0)
  );
  const prevEnd = new Date(start.getTime() - 1);

  return {
    period: 'MONTHLY',
    timezone: ANALYTICS_TIMEZONE,
    current: { start, end },
    previous: { start: prevStart, end: prevEnd },
  };
};

/**
 * Safely computes period-over-period difference and percentage change without division-by-zero.
 */
export const computePeriodComparison = (currentValue, previousValue) => {
  const current = Number(currentValue || 0);
  const previous = Number(previousValue || 0);
  const difference = current - previous;

  let percentageChange = null;
  if (previous === 0) {
    percentageChange = current === 0 ? 0 : null;
  } else {
    percentageChange = Number((((current - previous) / previous) * 100).toFixed(2));
  }

  return {
    current,
    previous,
    difference,
    percentageChange,
  };
};

/**
 * Formats { dateBucket, count } SQL rows into chart-ready { labels, datasets } structure.
 */
export const formatTimeSeriesChart = (rows, datasetLabel) => {
  return {
    labels: rows.map((r) => String(r.bucket)),
    datasets: [
      {
        label: datasetLabel,
        data: rows.map((r) => Number(r.count)),
      },
    ],
  };
};

/**
 * Formats a Date into UTC `YYYY-MM-DD` bucket matching MySQL DATE_FORMAT('%Y-%m-%d').
 */
export const toUtcDateBucket = (dateInput) => {
  const d = new Date(dateInput);
  return d.toISOString().slice(0, 10);
};

/**
 * Aggregates records into sorted `{ bucket, count }` UTC daily time-series rows.
 */
export const bucketCountByDate = (records, dateField) => {
  const counts = new Map();
  for (const row of records) {
    const val = row?.[dateField];
    if (!val) continue;
    const bucket = toUtcDateBucket(val);
    counts.set(bucket, (counts.get(bucket) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([bucket, count]) => ({ bucket, count }));
};
