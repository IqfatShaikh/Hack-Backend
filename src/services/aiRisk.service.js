import { prisma, runTransaction } from '../config/database.js';
import { env } from '../config/env.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import { logger } from '../utils/logger.js';
import { geminiOutputSchema } from '../validations/aiRisk.validation.js';

const AI_SAFETY_DISCLAIMER =
  'AI assessment is advisory only; it does not certify water potability/safety or confirm field contamination without human inspection.';

const UNSAFE_CLAIMS_REGEX = /\b(safe to drink|certified potable|confirmed contamination)\b/i;

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const ANALYSIS_INCLUDE = {
  incident: {
    select: {
      id: true,
      localityId: true,
      category: true,
      priority: true,
      status: true,
      address: true,
    },
  },
  sensorDevice: {
    select: {
      id: true,
      assetId: true,
      deviceName: true,
      localityId: true,
      sensorType: true,
    },
  },
  requestedBy: { select: { id: true, name: true, role: true } },
  reviewedBy: { select: { id: true, name: true, role: true } },
};

const sanitizeAiText = (text) => {
  if (UNSAFE_CLAIMS_REGEX.test(text)) {
    return `${text.replace(UNSAFE_CLAIMS_REGEX, 'requires qualified inspection')} (${AI_SAFETY_DISCLAIMER})`;
  }
  return text;
};

/**
 * Rule-based deterministic fallback used when Gemini API is not configured or temporarily unavailable.
 * Never certifies water safety or replaces Admin decision-making.
 */
const buildSafeFallbackAnalysis = ({ category, description, currentPriority }) => {
  const text = `${category} ${description}`.toLowerCase();
  let suggestedCategory = category;
  let riskScore = 55;
  let riskLevel = 'MEDIUM';
  let suggestedPriority = currentPriority || 'MEDIUM';

  if (text.includes('sewage') || text.includes('mixing')) {
    suggestedCategory = 'SEWAGE_MIXING';
    riskScore = 92;
    riskLevel = 'CRITICAL';
    suggestedPriority = 'URGENT';
  } else if (text.includes('burst') || text.includes('damaged') || text.includes('main road')) {
    suggestedCategory = 'DAMAGED_PIPELINE';
    riskScore = 85;
    riskLevel = 'HIGH';
    suggestedPriority = 'URGENT';
  } else if (text.includes('contaminat') || text.includes('turbid') || text.includes('odor')) {
    suggestedCategory = 'WATER_CONTAMINATION';
    riskScore = 88;
    riskLevel = 'CRITICAL';
    suggestedPriority = 'URGENT';
  } else if (text.includes('leak') || text.includes('overflow')) {
    suggestedCategory = text.includes('overflow') ? 'OVERFLOW' : 'PIPE_LEAK';
    riskScore = 72;
    riskLevel = 'HIGH';
    suggestedPriority = 'HIGH';
  } else if (text.includes('no water') || text.includes('pressure')) {
    suggestedCategory = text.includes('no water') ? 'NO_WATER_SUPPLY' : 'LOW_PRESSURE';
    riskScore = 50;
    riskLevel = 'MEDIUM';
    suggestedPriority = 'MEDIUM';
  }

  return {
    suggestedCategory,
    riskScore,
    riskLevel,
    suggestedPriority,
    summary: `Advisory risk screen for ${suggestedCategory.replace(/_/g, ' ').toLowerCase()} incident. Field verification is required.`,
    recommendation:
      riskLevel === 'CRITICAL' || riskLevel === 'HIGH'
        ? 'Request prompt field inspection and temporary isolation check by the assigned Ground Team.'
        : 'Schedule standard Ground Team inspection and monitor nearby locality sensor readings.',
  };
};

/**
 * Calls Google Gemini generateContent REST API using server-side key only, without sending citizen PII.
 */
export const invokeGeminiJsonAnalysis = async ({
  promptPayload,
  fetchFn = fetch,
  apiKey = process.env.GEMINI_API_KEY || env.ai.geminiApiKey,
}) => {
  if (!apiKey) {
    return { ok: false, reason: 'GEMINI_NOT_CONFIGURED' };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.ai.geminiModel
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemInstruction = [
    'You are the AQUANEX municipal water incident risk analyst.',
    'Respond strictly in JSON matching:',
    '{ "suggestedCategory": string|null, "riskScore": integer 0..100, "riskLevel": "LOW"|"MEDIUM"|"HIGH"|"CRITICAL", "suggestedPriority": "LOW"|"MEDIUM"|"HIGH"|"URGENT"|"CRITICAL", "summary": string, "recommendation": string }',
    'Never declare drinking water safe to drink or confirm contamination definitively without lab/human inspection.',
    'Do not include PII.',
  ].join(' ');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ai.geminiTimeoutMs);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: `${systemInstruction}\n\nINPUT:\n${JSON.stringify(promptPayload)}` }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      return { ok: false, reason: `GEMINI_HTTP_${response.status}` };
    }

    const body = await response.json();
    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return { ok: false, reason: 'GEMINI_EMPTY_RESPONSE' };
    }

    const parsedJson = JSON.parse(rawText);
    const validated = geminiOutputSchema.safeParse(parsedJson);
    if (!validated.success) {
      return { ok: false, reason: 'GEMINI_INVALID_SCHEMA' };
    }

    return { ok: true, data: validated.data };
  } catch (error) {
    logger.warn('Gemini API request failed; falling back safely', { message: error.message });
    return { ok: false, reason: 'GEMINI_REQUEST_FAILED' };
  } finally {
    clearTimeout(timeout);
  }
};

/**
 * Analyzes an incident with Gemini (or safe advisory fallback) and stores AiRiskAnalysis history.
 */
export const analyzeIncidentRisk = async ({
  requester,
  incidentId,
  fetchFn = fetch,
}) => {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: {
      id: true,
      localityId: true,
      category: true,
      description: true,
      address: true,
      locationSource: true,
      priority: true,
      status: true,
      createdAt: true,
      locality: { select: { id: true, name: true } },
    },
  });

  if (!incident) {
    throw ApiError.notFound('Incident not found');
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(incident.localityId)) {
      throw ApiError.forbidden('You do not have access to the requested locality');
    }
  }

  // Strip reporter PII before calling external AI provider
  const sanitizedInput = {
    incidentId: incident.id,
    localityName: incident.locality.name,
    category: incident.category,
    description: incident.description,
    addressArea: incident.address,
    currentPriority: incident.priority,
    status: incident.status,
  };

  const geminiResult = await invokeGeminiJsonAnalysis({
    promptPayload: sanitizedInput,
    fetchFn,
  });

  const resolved = geminiResult.ok
    ? geminiResult.data
    : buildSafeFallbackAnalysis({
        category: incident.category,
        description: incident.description,
        currentPriority: incident.priority,
      });

  const providerStatus = geminiResult.ok
    ? 'GEMINI_LIVE'
    : `FALLBACK_${geminiResult.reason}`;

  const analysisId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.AI_RISK_ANALYSES);

  const analysis = await prisma.aiRiskAnalysis.create({
    data: {
      id: analysisId,
      analysisScope: 'INCIDENT',
      incidentId: incident.id,
      requestedById: requester.id,
      suggestedCategory: resolved.suggestedCategory ?? incident.category,
      riskScore: resolved.riskScore,
      riskLevel: resolved.riskLevel,
      suggestedPriority: resolved.suggestedPriority,
      summary: sanitizeAiText(resolved.summary),
      recommendation: sanitizeAiText(resolved.recommendation),
      supportingContext: {
        disclaimer: AI_SAFETY_DISCLAIMER,
        localityName: incident.locality.name,
        incidentCategory: incident.category,
        incidentStatus: incident.status,
      },
      modelName: geminiResult.ok ? env.ai.geminiModel : 'aquanex-rule-fallback-v1',
      providerStatus,
    },
    include: ANALYSIS_INCLUDE,
  });

  return analysis;
};

/**
 * Analyzes unusual recent sensor patterns for a registered device using Gemini or safe advisory fallback.
 */
export const analyzeSensorPatternRisk = async ({
  requester,
  sensorId,
  fetchFn = fetch,
}) => {
  const sensor = await prisma.sensorDevice.findUnique({
    where: { id: sensorId },
    select: {
      id: true,
      assetId: true,
      deviceName: true,
      sensorType: true,
      localityId: true,
      locality: { select: { id: true, name: true } },
    },
  });

  if (!sensor) {
    throw ApiError.notFound('Sensor device not found');
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(sensor.localityId)) {
      throw ApiError.forbidden('You do not have access to the requested locality');
    }
  }

  const [recentReadings, activeAlerts] = await Promise.all([
    prisma.sensorReading.findMany({
      where: { deviceId: sensor.id },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      take: 15,
      select: { parameter: true, value: true, unit: true, source: true, recordedAt: true },
    }),
    prisma.sensorAlert.findMany({
      where: { deviceId: sensor.id, status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } },
      orderBy: { lastDetectedAt: 'desc' },
      take: 5,
      select: { id: true, parameter: true, severity: true, observedValue: true, thresholdValue: true, occurrenceCount: true },
    }),
  ]);

  const sanitizedInput = {
    sensorAssetId: sensor.assetId,
    sensorType: sensor.sensorType,
    localityName: sensor.locality.name,
    recentReadings: recentReadings.map((r) => ({
      parameter: r.parameter,
      value: Number(r.value),
      unit: r.unit,
      source: r.source,
      recordedAt: r.recordedAt.toISOString(),
    })),
    activeAlerts: activeAlerts.map((a) => ({
      parameter: a.parameter,
      severity: a.severity,
      observedValue: Number(a.observedValue),
      thresholdValue: Number(a.thresholdValue),
      occurrenceCount: a.occurrenceCount,
    })),
  };

  const geminiResult = await invokeGeminiJsonAnalysis({
    promptPayload: sanitizedInput,
    fetchFn,
  });

  const hasCritical = activeAlerts.some((a) => a.severity === 'CRITICAL');
  const fallback = {
    suggestedCategory: 'SENSOR_ANOMALY',
    riskScore: hasCritical ? 86 : activeAlerts.length > 0 ? 68 : 25,
    riskLevel: hasCritical ? 'CRITICAL' : activeAlerts.length > 0 ? 'HIGH' : 'LOW',
    suggestedPriority: hasCritical ? 'URGENT' : activeAlerts.length > 0 ? 'HIGH' : 'LOW',
    summary: `Analyzed ${recentReadings.length} recent readings and ${activeAlerts.length} active alerts for ${sensor.assetId}.`,
    recommendation:
      activeAlerts.length > 0
        ? 'Dispatch field verification near the sensor monitoring point to inspect flow/pressure or calibration.'
        : 'Continue routine telemetry monitoring.',
  };

  const resolved = geminiResult.ok ? geminiResult.data : fallback;

  const analysisId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.AI_RISK_ANALYSES);

  return prisma.aiRiskAnalysis.create({
    data: {
      id: analysisId,
      analysisScope: 'SENSOR_PATTERN',
      sensorDeviceId: sensor.id,
      sensorAlertId: activeAlerts[0]?.id ?? null,
      requestedById: requester.id,
      suggestedCategory: resolved.suggestedCategory ?? 'SENSOR_ANOMALY',
      riskScore: resolved.riskScore,
      riskLevel: resolved.riskLevel,
      suggestedPriority: resolved.suggestedPriority,
      summary: sanitizeAiText(resolved.summary),
      recommendation: sanitizeAiText(resolved.recommendation),
      supportingContext: {
        disclaimer: AI_SAFETY_DISCLAIMER,
        readingSampleSize: recentReadings.length,
        activeAlertCount: activeAlerts.length,
      },
      modelName: geminiResult.ok ? env.ai.geminiModel : 'aquanex-rule-fallback-v1',
      providerStatus: geminiResult.ok ? 'GEMINI_LIVE' : `FALLBACK_${geminiResult.reason}`,
    },
    include: ANALYSIS_INCLUDE,
  });
};

/**
 * Retrieves AI analysis history for an incident.
 */
export const getIncidentAnalyses = async ({ requester, incidentId }) => {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: { id: true, localityId: true },
  });

  if (!incident) {
    throw ApiError.notFound('Incident not found');
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(incident.localityId)) {
      throw ApiError.forbidden('You do not have access to the requested locality');
    }
  }

  return prisma.aiRiskAnalysis.findMany({
    where: { incidentId },
    include: ANALYSIS_INCLUDE,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
};

/**
 * Lists AI analyses with pagination and role-based locality scoping.
 */
export const listAiAnalyses = async ({ requester, filters }) => {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  const where = {};
  if (filters.incidentId) {
    where.incidentId = filters.incidentId;
  }
  if (filters.sensorDeviceId) {
    where.sensorDeviceId = filters.sensorDeviceId;
  }
  if (filters.reviewStatus) {
    where.reviewStatus = filters.reviewStatus;
  }
  if (filters.riskLevel) {
    where.riskLevel = filters.riskLevel;
  }
  if (filters.scope) {
    where.analysisScope = filters.scope;
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    where.OR = [
      { incident: { localityId: { in: permittedIds } } },
      { sensorDevice: { localityId: { in: permittedIds } } },
    ];
  }

  const [analyses, total] = await Promise.all([
    prisma.aiRiskAnalysis.findMany({
      where,
      include: ANALYSIS_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.aiRiskAnalysis.count({ where }),
  ]);

  return {
    analyses,
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  };
};

/**
 * Admin-only: accepts or rejects an AI recommendation without letting AI replace Admin authority.
 */
export const reviewAiAnalysis = async ({
  requester,
  analysisId,
  reviewStatus,
  reviewNote,
  applySuggestedPriority,
}) => {
  const existing = await prisma.aiRiskAnalysis.findUnique({
    where: { id: analysisId },
    include: { incident: { select: { id: true, priority: true } } },
  });

  if (!existing) {
    throw ApiError.notFound('AI analysis record not found');
  }

  const mappedPriority =
    existing.suggestedPriority === 'URGENT' ? 'CRITICAL' : existing.suggestedPriority;

  return runTransaction(async (tx) => {
    const updated = await tx.aiRiskAnalysis.update({
      where: { id: analysisId },
      data: {
        reviewStatus,
        reviewedById: requester.id,
        reviewNote: reviewNote ?? null,
        reviewedAt: new Date(),
      },
      include: ANALYSIS_INCLUDE,
    });

    if (
      reviewStatus === 'ACCEPTED' &&
      applySuggestedPriority &&
      existing.incidentId &&
      ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(mappedPriority)
    ) {
      await tx.incident.update({
        where: { id: existing.incidentId },
        data: { priority: mappedPriority },
      });
    }

    return updated;
  });
};
