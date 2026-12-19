import { prisma } from '../config/database.js';
import {
  ALERT_SEVERITY,
  ALERT_STATUS,
  SENSOR_DEVICE_STATUS,
  SENSOR_HEALTH_STATE,
  SENSOR_PARAMETER,
} from '../constants/iot.js';
import {
  bucketCountByDate,
  computePeriodComparison,
  formatTimeSeriesChart,
  resolveTimeWindows,
  toUtcDateBucket,
} from './analytics.helpers.js';
import { computeSensorHealthState } from './sensor.service.js';

const SIMULATED_SOURCES = ['SIMULATED', 'SIMULATOR'];
const PHYSICAL_OR_OTHER_SOURCES = ['ACTUAL', 'MQTT', 'HTTP_WEBHOOK', 'MANUAL_CALIBRATION'];
const WATER_QUALITY_PARAMS = [
  SENSOR_PARAMETER.PH,
  SENSOR_PARAMETER.TURBIDITY,
  SENSOR_PARAMETER.TDS,
  SENSOR_PARAMETER.CHLORINE,
  SENSOR_PARAMETER.TEMPERATURE,
  SENSOR_PARAMETER.DISSOLVED_OXYGEN,
];

const resolveSourceFilter = (sourceFilter = 'ALL') => {
  if (sourceFilter === 'ACTUAL') {
    return { in: ['ACTUAL'] };
  }
  if (sourceFilter === 'SIMULATED') {
    return { in: SIMULATED_SOURCES };
  }
  return undefined;
};

/**
 * Computes sensor fleet health, reading statistics (strictly separated by unit & source),
 * water flow/level/quality summaries, and alert analytics.
 */
export const getSensorAndWaterAnalytics = async ({
  localityIds = null,
  filters = {},
}) => {
  const hasExplicitRange = Boolean(filters.startDate || filters.endDate);
  const dateRange = hasExplicitRange
    ? resolveTimeWindows({
        period: 'CUSTOM',
        startDate: filters.startDate,
        endDate: filters.endDate,
      }).current
    : null;

  const sourceFilter = filters.source || 'ALL';
  const deviceWhere = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};

  const readingWhere = {
    ...(localityIds ? { device: deviceWhere } : {}),
    ...(filters.parameter ? { parameter: filters.parameter } : {}),
    ...(resolveSourceFilter(sourceFilter) ? { source: resolveSourceFilter(sourceFilter) } : {}),
    ...(dateRange ? { recordedAt: { gte: dateRange.start, lte: dateRange.end } } : {}),
  };

  // Unfiltered-by-source reading breakdown so ACTUAL vs SIMULATED totals are always transparent
  const readingBreakdownWhere = {
    ...(localityIds ? { device: deviceWhere } : {}),
    ...(filters.parameter ? { parameter: filters.parameter } : {}),
    ...(dateRange ? { recordedAt: { gte: dateRange.start, lte: dateRange.end } } : {}),
  };

  const alertWhere = {
    ...(localityIds ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 } : {}),
    ...(filters.parameter ? { parameter: filters.parameter } : {}),
    ...(dateRange
      ? { firstDetectedAt: { gte: dateRange.start, lte: dateRange.end } }
      : {}),
  };

  const [
    devices,
    sourceCounts,
    parameterUnitAggs,
    matchingReadings,
    alertStatusGroups,
    alertSeverityGroups,
    alertLocalityGroups,
    topAlertingGroups,
    alertsForTimeSeries,
    recentAlerts,
    localities,
  ] = await Promise.all([
    prisma.sensorDevice.findMany({
      where: deviceWhere,
      select: {
        id: true,
        assetId: true,
        deviceName: true,
        localityId: true,
        sensorType: true,
        deviceStatus: true,
        isActive: true,
        lastSeenAt: true,
      },
    }),
    prisma.sensorReading.groupBy({
      by: ['source'],
      where: readingBreakdownWhere,
      _count: { _all: true },
    }),
    prisma.sensorReading.groupBy({
      by: ['parameter', 'unit', 'source'],
      where: readingWhere,
      _count: { _all: true },
      _avg: { value: true },
      _min: { value: true },
      _max: { value: true },
    }),
    prisma.sensorReading.findMany({
      where: readingWhere,
      select: {
        parameter: true,
        unit: true,
        source: true,
        value: true,
        recordedAt: true,
        device: {
          select: {
            id: true,
            assetId: true,
            deviceName: true,
          },
        },
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
    }),
    prisma.sensorAlert.groupBy({
      by: ['status'],
      where: alertWhere,
      _count: { _all: true },
    }),
    prisma.sensorAlert.groupBy({
      by: ['severity'],
      where: alertWhere,
      _count: { _all: true },
    }),
    prisma.sensorAlert.groupBy({
      by: ['localityId'],
      where: alertWhere,
      _count: { _all: true },
    }),
    prisma.sensorAlert.groupBy({
      by: ['deviceId'],
      where: alertWhere,
      _count: { _all: true },
      orderBy: { _count: { deviceId: 'desc' } },
      take: 5,
    }),
    prisma.sensorAlert.findMany({
      where: alertWhere,
      select: { firstDetectedAt: true },
    }),
    prisma.sensorAlert.findMany({
      where: alertWhere,
      select: {
        id: true,
        deviceId: true,
        localityId: true,
        parameter: true,
        severity: true,
        status: true,
        title: true,
        observedValue: true,
        thresholdValue: true,
        unit: true,
        occurrenceCount: true,
        firstDetectedAt: true,
        lastDetectedAt: true,
        device: { select: { id: true, assetId: true, deviceName: true } },
        locality: { select: { id: true, name: true } },
      },
      orderBy: [{ lastDetectedAt: 'desc' }, { id: 'desc' }],
      take: filters.limit ?? 20,
    }),
    prisma.locality.findMany({
      where: localityIds ? { id: { in: localityIds } } : undefined,
      select: { id: true, name: true },
    }),
  ]);

  // Sensor overview & dynamic connectivity
  const sensorSummary = {
    totalSensors: devices.length,
    activeSensors: 0,
    inactiveSensors: 0,
    maintenanceSensors: 0,
    onlineSensors: 0,
    offlineSensors: 0,
    neverConnectedSensors: 0,
  };

  const deviceMap = new Map();
  for (const dev of devices) {
    deviceMap.set(dev.id, dev);
    if (dev.deviceStatus === SENSOR_DEVICE_STATUS.ACTIVE) {
      sensorSummary.activeSensors += 1;
    } else if (dev.deviceStatus === SENSOR_DEVICE_STATUS.INACTIVE) {
      sensorSummary.inactiveSensors += 1;
    } else if (dev.deviceStatus === SENSOR_DEVICE_STATUS.MAINTENANCE) {
      sensorSummary.maintenanceSensors += 1;
    }

    const health = computeSensorHealthState(dev);
    if (health === SENSOR_HEALTH_STATE.ONLINE) {
      sensorSummary.onlineSensors += 1;
    } else if (health === SENSOR_HEALTH_STATE.OFFLINE) {
      sensorSummary.offlineSensors += 1;
    } else if (health === SENSOR_HEALTH_STATE.NEVER_CONNECTED) {
      sensorSummary.neverConnectedSensors += 1;
    }
  }

  // Reading source breakdown (ACTUAL vs SIMULATED vs legacy)
  const sourceBreakdown = {
    ACTUAL: 0,
    SIMULATED: 0,
    SIMULATOR: 0,
    MQTT: 0,
    HTTP_WEBHOOK: 0,
    MANUAL_CALIBRATION: 0,
  };
  let totalAllSources = 0;
  for (const row of sourceCounts) {
    sourceBreakdown[row.source] = row._count._all;
    totalAllSources += row._count._all;
  }

  // Compute latest per (parameter, unit, source) and daily trends directly from ordered MongoDB readings
  const latestByParamUnitSource = [];
  const seenLatestKeys = new Set();
  const readingTrendMap = new Map();

  for (const r of matchingReadings) {
    const latestKey = `${r.parameter}|${r.unit}|${r.source}`;
    if (!seenLatestKeys.has(latestKey) && latestByParamUnitSource.length < 50) {
      seenLatestKeys.add(latestKey);
      latestByParamUnitSource.push({
        parameter: r.parameter,
        unit: r.unit,
        source: r.source,
        value: r.value,
        recordedAt: r.recordedAt,
        deviceId: r.device?.id ?? null,
        assetId: r.device?.assetId ?? null,
        deviceName: r.device?.deviceName ?? null,
      });
    }

    const bucket = toUtcDateBucket(r.recordedAt);
    const trendKey = `${bucket}|${r.parameter}|${r.unit}|${r.source}`;
    let entry = readingTrendMap.get(trendKey);
    if (!entry) {
      entry = {
        bucket,
        parameter: r.parameter,
        unit: r.unit,
        source: r.source,
        count: 0,
        sum: 0,
      };
      readingTrendMap.set(trendKey, entry);
    }
    entry.count += 1;
    entry.sum += Number(r.value);
  }

  const readingsOverTimeRows = Array.from(readingTrendMap.values())
    .sort((a, b) => (a.bucket < b.bucket ? -1 : a.bucket > b.bucket ? 1 : 0))
    .map((g) => ({
      bucket: g.bucket,
      parameter: g.parameter,
      unit: g.unit,
      source: g.source,
      count: g.count,
      avgValue: g.count > 0 ? g.sum / g.count : null,
    }));

  const alertsOverTimeRows = bucketCountByDate(alertsForTimeSeries, 'firstDetectedAt');

  const latestMap = new Map();
  for (const row of latestByParamUnitSource) {
    const key = `${row.parameter}|${row.unit}|${row.source}`;
    if (!latestMap.has(key)) {
      latestMap.set(key, {
        value: Number(row.value),
        recordedAt: row.recordedAt,
        deviceId: row.deviceId,
        assetId: row.assetId,
        deviceName: row.deviceName,
      });
    }
  }

  // Group stats strictly by (parameter, unit, source) so units & ACTUAL/SIMULATED are never mixed
  const seriesByParam = parameterUnitAggs.map((row) => {
    const key = `${row.parameter}|${row.unit}|${row.source}`;
    const latest = latestMap.get(key) || null;
    return {
      parameter: row.parameter,
      unit: row.unit,
      source: row.source,
      isSimulated: SIMULATED_SOURCES.includes(row.source),
      count: row._count._all,
      averageValue: row._avg.value != null ? Number(Number(row._avg.value).toFixed(4)) : null,
      minValue: row._min.value != null ? Number(row._min.value) : null,
      maxValue: row._max.value != null ? Number(row._max.value) : null,
      latestReading: latest,
    };
  });

  const waterFlow = seriesByParam.filter((s) => s.parameter === SENSOR_PARAMETER.FLOW_RATE);
  const waterLevel = seriesByParam.filter((s) => s.parameter === SENSOR_PARAMETER.WATER_LEVEL);
  const pressure = seriesByParam.filter((s) => s.parameter === SENSOR_PARAMETER.PRESSURE);
  const waterQuality = {};
  for (const param of WATER_QUALITY_PARAMS) {
    const entries = seriesByParam.filter((s) => s.parameter === param);
    if (entries.length > 0) {
      waterQuality[param] = entries;
    }
  }

  const readingTrends = readingsOverTimeRows.map((r) => ({
    date: String(r.bucket),
    parameter: r.parameter,
    unit: r.unit,
    source: r.source,
    count: Number(r.count),
    averageValue: r.avgValue != null ? Number(Number(r.avgValue).toFixed(4)) : null,
  }));

  // Alert summary
  const alertsByStatus = {
    [ALERT_STATUS.ACTIVE]: 0,
    [ALERT_STATUS.ACKNOWLEDGED]: 0,
    [ALERT_STATUS.RESOLVED]: 0,
  };
  let totalAlerts = 0;
  for (const row of alertStatusGroups) {
    alertsByStatus[row.status] = row._count._all;
    totalAlerts += row._count._all;
  }

  const alertsBySeverity = {
    [ALERT_SEVERITY.WARNING]: 0,
    [ALERT_SEVERITY.CRITICAL]: 0,
  };
  for (const row of alertSeverityGroups) {
    alertsBySeverity[row.severity] = row._count._all;
  }

  const localityMap = new Map(localities.map((l) => [l.id, l.name]));
  const alertsByLocality = alertLocalityGroups.map((row) => ({
    localityId: row.localityId,
    localityName: localityMap.get(row.localityId) || `Locality #${row.localityId}`,
    count: row._count._all,
  }));

  const topAlertingSensors = topAlertingGroups.map((row) => {
    const dev = deviceMap.get(row.deviceId);
    return {
      deviceId: row.deviceId,
      assetId: dev?.assetId || null,
      deviceName: dev?.deviceName || `Sensor #${row.deviceId}`,
      alertCount: row._count._all,
    };
  });

  const filteredReadingTotal = seriesByParam.reduce((acc, item) => acc + item.count, 0);

  return {
    sensors: sensorSummary,
    readings: {
      sourceFilter,
      totalReadingsMatchingFilter: filteredReadingTotal,
      sourceBreakdown: {
        total: totalAllSources,
        actualReadings: sourceBreakdown.ACTUAL,
        simulatedReadings: sourceBreakdown.SIMULATED + sourceBreakdown.SIMULATOR,
        otherSources: {
          MQTT: sourceBreakdown.MQTT,
          HTTP_WEBHOOK: sourceBreakdown.HTTP_WEBHOOK,
          MANUAL_CALIBRATION: sourceBreakdown.MANUAL_CALIBRATION,
        },
      },
      groupedMetrics: seriesByParam,
      trends: readingTrends,
    },
    waterMonitoring: {
      notice:
        'Sensor indicators are grouped strictly by parameter, unit, and source. Basic indicators do not certify drinking-water safety.',
      waterFlow,
      waterLevel,
      pressure,
      waterQualityIndicators: waterQuality,
    },
    alerts: {
      totalAlerts,
      activeAlerts: alertsByStatus.ACTIVE,
      acknowledgedAlerts: alertsByStatus.ACKNOWLEDGED,
      resolvedAlerts: alertsByStatus.RESOLVED,
      warningAlerts: alertsBySeverity.WARNING,
      criticalAlerts: alertsBySeverity.CRITICAL,
      byStatus: alertsByStatus,
      bySeverity: alertsBySeverity,
      byLocality: alertsByLocality,
      topAlertingSensors,
      recentAbnormalAlerts: recentAlerts,
      charts: {
        alertsOverTime: formatTimeSeriesChart(alertsOverTimeRows, 'Sensor Alerts'),
      },
    },
  };
};

/**
 * Period-over-period sensor reading & alert comparison.
 */
export const getSensorPeriodComparison = async ({
  localityIds = null,
  windows,
  sourceFilter = 'ALL',
}) => {
  const deviceFilter = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};
  const alertLocFilter = localityIds
    ? { localityId: localityIds.length > 0 ? { in: localityIds } : -1 }
    : {};
  const sourceWhere = resolveSourceFilter(sourceFilter);

  const [currReadings, prevReadings, currAlerts, prevAlerts] = await Promise.all([
    prisma.sensorReading.count({
      where: {
        ...(localityIds ? { device: deviceFilter } : {}),
        ...(sourceWhere ? { source: sourceWhere } : {}),
        recordedAt: { gte: windows.current.start, lte: windows.current.end },
      },
    }),
    prisma.sensorReading.count({
      where: {
        ...(localityIds ? { device: deviceFilter } : {}),
        ...(sourceWhere ? { source: sourceWhere } : {}),
        recordedAt: { gte: windows.previous.start, lte: windows.previous.end },
      },
    }),
    prisma.sensorAlert.count({
      where: {
        ...alertLocFilter,
        firstDetectedAt: { gte: windows.current.start, lte: windows.current.end },
      },
    }),
    prisma.sensorAlert.count({
      where: {
        ...alertLocFilter,
        firstDetectedAt: { gte: windows.previous.start, lte: windows.previous.end },
      },
    }),
  ]);

  return {
    readings: computePeriodComparison(currReadings, prevReadings),
    sensorAlerts: computePeriodComparison(currAlerts, prevAlerts),
    physicalOnlyCountNote:
      sourceFilter === 'ALL'
        ? `Includes ${PHYSICAL_OR_OTHER_SOURCES.join('/')} and ${SIMULATED_SOURCES.join('/')} sources; pass source=ACTUAL for physical-only counts.`
        : undefined,
  };
};
