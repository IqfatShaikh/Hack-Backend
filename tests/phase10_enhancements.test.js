import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { invokeGeminiJsonAnalysis, analyzeIncidentRisk } = await import('../src/services/aiRisk.service.js');

let server;
let baseUrl;
const createdIncidentIds = [];
const createdComplaintIds = [];
const createdSensorIds = [];

const requestJson = async (method, urlPath, body = null, token = null, extraHeaders = {}) => {
  const headers = { ...extraHeaders };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { statusCode: res.status, body: data };
};

const loginAs = async (email, password = 'Aquanex@123') => {
  const res = await requestJson('POST', '/api/v1/auth/login', { email, password });
  assert.equal(res.statusCode, 200, `Login failed for ${email}`);
  return res.body.data;
};

test.before(async () => {
  await connectDatabase();
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  try {
    if (createdComplaintIds.length > 0) {
      await prisma.publicComplaint.deleteMany({ where: { id: { in: createdComplaintIds } } });
    }
    if (createdSensorIds.length > 0) {
      await prisma.aiRiskAnalysis.deleteMany({ where: { sensorDeviceId: { in: createdSensorIds } } });
      const alerts = await prisma.sensorAlert.findMany({
        where: { deviceId: { in: createdSensorIds } },
        select: { id: true },
      });
      const alertIds = alerts.map((a) => a.id);
      if (alertIds.length > 0) {
        await prisma.notification.deleteMany({
          where: { eventType: 'SENSOR_ALERT', relatedRecordId: { in: alertIds } },
        });
      }
      await prisma.sensorAlert.deleteMany({ where: { deviceId: { in: createdSensorIds } } });
      await prisma.sensorThreshold.deleteMany({ where: { deviceId: { in: createdSensorIds } } });
      await prisma.sensorReading.deleteMany({ where: { deviceId: { in: createdSensorIds } } });
      await prisma.sensorDevice.deleteMany({ where: { id: { in: createdSensorIds } } });
    }
    if (createdIncidentIds.length > 0) {
      // Clear any remaining suggestedIncident references before deleting incidents
      await prisma.sensorAlert.updateMany({
        where: { suggestedIncidentId: { in: createdIncidentIds } },
        data: { suggestedIncidentId: null },
      });
      await prisma.aiRiskAnalysis.deleteMany({ where: { incidentId: { in: createdIncidentIds } } });
      await prisma.notification.deleteMany({
        where: {
          eventType: { in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED'] },
          relatedRecordId: { in: createdIncidentIds },
        },
      });
      await prisma.statusHistory.deleteMany({
        where: { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
      });
      await prisma.incident.deleteMany({ where: { id: { in: createdIncidentIds } } });
    }
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDatabase();
  }
});

test('Milestone 1 (AI Risk Analysis): Gemini live/invalid/unavailable handling, PII exclusion, history & Admin review', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const incRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'DAMAGED_PIPELINE',
      description: 'There is a damaged water pipeline near the main road, and water is continuously leaking.',
      latitude: 12.9782,
      longitude: 77.6408,
      address: 'Main Road Junction, Indiranagar Zone 4',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(incRes.statusCode, 201);
  const incidentId = incRes.body.data.incident.id;
  createdIncidentIds.push(incidentId);

  // 1. Role protections: Citizen cannot trigger/review AI analysis
  assert.equal(
    (await requestJson('POST', `/api/v1/ai/incidents/${incidentId}/analyze`, {}, ananya.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        `/api/v1/ai/incidents/${incidentId}/analyze`,
        {},
        koramangalaHead.tokens.accessToken
      )
    ).statusCode,
    403
  );

  // 2. Valid Gemini response (mock fetch verifying PII is excluded & unsafe claims sanitized)
  let capturedPromptBody = '';
  const validMockFetch = async (_url, init) => {
    capturedPromptBody = init.body;
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    suggestedCategory: 'DAMAGED_PIPELINE',
                    riskScore: 85,
                    riskLevel: 'HIGH',
                    suggestedPriority: 'URGENT',
                    summary: 'Potential pipeline damage causing continuous water wastage; water is not safe to drink.',
                    recommendation: 'Request immediate field inspection.',
                  }),
                },
              ],
            },
          },
        ],
      }),
    };
  };

  // Temporarily override GEMINI_API_KEY via service direct test + HTTP fallback test
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fake-test-gemini-key';
  const liveMocked = await analyzeIncidentRisk({
    requester: admin.user,
    incidentId,
    fetchFn: validMockFetch,
  });
  assert.equal(liveMocked.providerStatus, 'GEMINI_LIVE');
  assert.equal(liveMocked.riskScore, 85);
  assert.equal(liveMocked.riskLevel, 'HIGH');
  assert.equal(liveMocked.suggestedPriority, 'URGENT');
  assert.equal(capturedPromptBody.includes('citizen.ananya@aquanex.io'), false);
  assert.equal(capturedPromptBody.includes('Ananya Verma'), false);
  assert.equal(/safe to drink/i.test(liveMocked.summary), false);

  // 3. Invalid Gemini JSON schema rejected gracefully
  const badGemini = await invokeGeminiJsonAnalysis({
    promptPayload: { test: true },
    apiKey: 'fake-test-gemini-key',
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '{"riskScore": 999}' }] } }] }),
    }),
  });
  assert.equal(badGemini.ok, false);
  assert.equal(badGemini.reason, 'GEMINI_INVALID_SCHEMA');

  // 4. Gemini network failure handled gracefully via API endpoint fallback
  if (prevKey === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = prevKey;
  }

  const httpAnalyzeRes = await requestJson(
    'POST',
    `/api/v1/ai/incidents/${incidentId}/analyze`,
    {},
    indiraHead.tokens.accessToken
  );
  assert.equal(httpAnalyzeRes.statusCode, 201);
  const analysisId = httpAnalyzeRes.body.data.analysis.id;
  assert.ok(httpAnalyzeRes.body.data.analysis.riskScore >= 0 && httpAnalyzeRes.body.data.analysis.riskScore <= 100);

  // 5. History retrieval & Admin review (Locality Head cannot perform Admin review -> 403)
  const historyRes = await requestJson(
    'GET',
    `/api/v1/ai/incidents/${incidentId}/analysis`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(historyRes.statusCode, 200);
  assert.ok(historyRes.body.data.analyses.length >= 2);

  assert.equal(
    (
      await requestJson(
        'PATCH',
        `/api/v1/ai/analyses/${analysisId}/review`,
        { reviewStatus: 'ACCEPTED' },
        indiraHead.tokens.accessToken
      )
    ).statusCode,
    403
  );

  const reviewRes = await requestJson(
    'PATCH',
    `/api/v1/ai/analyses/${analysisId}/review`,
    {
      reviewStatus: 'ACCEPTED',
      reviewNote: 'Confirmed main road rupture risk; escalating priority.',
      applySuggestedPriority: true,
    },
    admin.tokens.accessToken
  );
  assert.equal(reviewRes.statusCode, 200);
  assert.equal(reviewRes.body.data.analysis.reviewStatus, 'ACCEPTED');

  const updatedIncident = await prisma.incident.findUnique({ where: { id: incidentId } });
  const expectedAppliedPriority =
    httpAnalyzeRes.body.data.analysis.suggestedPriority === 'URGENT'
      ? 'CRITICAL'
      : httpAnalyzeRes.body.data.analysis.suggestedPriority;
  assert.equal(updatedIncident.priority, expectedAppliedPriority);
});

test('Milestone 2 (Public Pipeline Complaints): Authority directory, linking, external reference, follow-up & isolation', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // 1. Official authority directory
  const authRes = await requestJson(
    'GET',
    '/api/v1/public-complaints/authorities',
    null,
    ananya.tokens.accessToken
  );
  assert.equal(authRes.statusCode, 200);
  assert.ok(authRes.body.data.authorities.some((a) => a.authorityCode === 'BWSSB' && a.automatedSubmissionSupported === false));

  // Create incident for Ananya
  const incRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Sub-main street leak requiring municipal docket tracking.',
      latitude: 12.977,
      longitude: 77.64,
      address: '8th Main, Indiranagar Zone 4',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(incRes.statusCode, 201);
  const incId = incRes.body.data.incident.id;
  createdIncidentIds.push(incId);

  // 2. Invalid authority rejected -> 400
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/public-complaints',
        { incidentId: incId, authorityCode: 'FAKE_BOARD' },
        ananya.tokens.accessToken
      )
    ).statusCode,
    400
  );

  // 3. Karthik cannot link complaint to Ananya's incident -> 403
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/public-complaints',
        { incidentId: incId, authorityCode: 'BWSSB' },
        karthik.tokens.accessToken
      )
    ).statusCode,
    403
  );

  // 4. Ananya creates draft complaint (NOT_SUBMITTED)
  const createRes = await requestJson(
    'POST',
    '/api/v1/public-complaints',
    { incidentId: incId, authorityCode: 'BWSSB', remarks: 'Preparing official portal submission.' },
    ananya.tokens.accessToken
  );
  assert.equal(createRes.statusCode, 201);
  const complaint = createRes.body.data.complaint;
  createdComplaintIds.push(complaint.id);
  assert.equal(complaint.submissionStatus, 'NOT_SUBMITTED');

  // 5. Duplicate record for same incident + authority rejected -> 409
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/public-complaints',
        { incidentId: incId, authorityCode: 'BWSSB' },
        ananya.tokens.accessToken
      )
    ).statusCode,
    409
  );

  // 6. Updating status before externalReferenceNumber rejected -> 400
  assert.equal(
    (
      await requestJson(
        'PATCH',
        `/api/v1/public-complaints/${complaint.id}/status`,
        { submissionStatus: 'ACKNOWLEDGED' },
        ananya.tokens.accessToken
      )
    ).statusCode,
    400
  );

  // 7. Record external reference number -> auto-moves NOT_SUBMITTED to SUBMITTED
  const refNum = `BWSSB-${Date.now()}`;
  const refRes = await requestJson(
    'PATCH',
    `/api/v1/public-complaints/${complaint.id}/reference`,
    { externalReferenceNumber: refNum },
    ananya.tokens.accessToken
  );
  assert.equal(refRes.statusCode, 200);
  assert.equal(refRes.body.data.complaint.submissionStatus, 'SUBMITTED');
  assert.equal(refRes.body.data.complaint.externalReferenceNumber, refNum);

  // 8. Add follow-up & update status -> 200; cross-user blocked -> 403
  const fuRes = await requestJson(
    'PATCH',
    `/api/v1/public-complaints/${complaint.id}/follow-up`,
    { remarks: 'Called ward helpline; inspection scheduled.' },
    ananya.tokens.accessToken
  );
  assert.equal(fuRes.statusCode, 200);
  assert.ok(fuRes.body.data.complaint.lastFollowUpAt);

  assert.equal(
    (
      await requestJson(
        'GET',
        `/api/v1/public-complaints/${complaint.id}`,
        null,
        karthik.tokens.accessToken
      )
    ).statusCode,
    403
  );
});

test('Milestones 3, 4 & 5: Advanced Leakage Detection, Live Monitoring Dashboard & Nearby Community Reports', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });

  // Create incident with sensitive internalNotes to verify Nearby Reports privacy sanitization
  const incRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Nearby leak around 12.9781, 77.6409 for community radar.',
      latitude: 12.9781,
      longitude: 77.6409,
      address: '100 Ft Rd Near Metro, Indiranagar Zone 4',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(incRes.statusCode, 201);
  const incId = incRes.body.data.incident.id;
  createdIncidentIds.push(incId);

  await requestJson(
    'PATCH',
    `/api/v1/incidents/${incId}`,
    { internalNotes: 'CONFIDENTIAL STAFF NOTE DO NOT EXPOSE TO COMMUNITY' },
    indiraHead.tokens.accessToken
  );

  // MILESTONE 3: Flow anomaly + deduplication + suggested incident + human verification
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const sensorRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: `M3 Flow Anomaly Node ${suffix}`,
      assetId: `AQX-M3-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_FLOW',
      latitude: 12.9782,
      longitude: 77.6408,
    },
    admin.tokens.accessToken
  );
  assert.equal(sensorRes.statusCode, 201);
  const sensor = sensorRes.body.data.sensor;
  const devToken = sensorRes.body.data.deviceCredentials.deviceToken;
  createdSensorIds.push(sensor.id);

  await requestJson(
    'PUT',
    `/api/v1/sensors/${sensor.id}/thresholds`,
    { parameter: 'FLOW_RATE', unit: 'LPM', maxWarning: 25, maxCritical: 60 },
    admin.tokens.accessToken
  );

  const devHeaders = { 'x-device-id': sensor.assetId, 'x-device-token': devToken };
  const flow1 = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { sensorId: sensor.id, parameter: 'FLOW_RATE', value: 35, unit: 'LPM', recordedAt: new Date().toISOString() },
    null,
    devHeaders
  );
  assert.equal(flow1.statusCode, 201);
  const alertId = flow1.body.data.evaluation.alert.id;
  assert.equal(flow1.body.data.evaluation.alert.anomalyType, 'FLOW_ANOMALY');

  // Repeated abnormal flow reading increments occurrence & flags REPEATED_ABNORMAL once >=2 prior hits
  await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { sensorId: sensor.id, parameter: 'FLOW_RATE', value: 40, unit: 'LPM', recordedAt: new Date().toISOString() },
    null,
    devHeaders
  );
  const flow3 = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { sensorId: sensor.id, parameter: 'FLOW_RATE', value: 42, unit: 'LPM', recordedAt: new Date().toISOString() },
    null,
    devHeaders
  );
  assert.equal(flow3.body.data.evaluation.alert.anomalyType, 'REPEATED_ABNORMAL');

  // Suggested candidate incidents + human review
  const suggestRes = await requestJson(
    'GET',
    `/api/v1/sensor-alerts/${alertId}/suggested-incidents`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(suggestRes.statusCode, 200);
  assert.ok(suggestRes.body.data.suggestedIncidents.some((i) => i.id === incId));

  const reviewRes = await requestJson(
    'PATCH',
    `/api/v1/sensor-alerts/${alertId}/review`,
    {
      humanReviewStatus: 'LINKED_TO_INCIDENT',
      suggestedIncidentId: incId,
      reviewNote: 'Verified matching downstream pipe leak.',
    },
    indiraHead.tokens.accessToken
  );
  assert.equal(reviewRes.statusCode, 200);
  assert.equal(reviewRes.body.data.alert.humanReviewStatus, 'LINKED_TO_INCIDENT');
  assert.equal(reviewRes.body.data.alert.suggestedIncidentId, incId);

  const anomalyHistRes = await requestJson(
    'GET',
    `/api/v1/sensor-alerts/anomalies/history?humanReviewStatus=LINKED_TO_INCIDENT`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(anomalyHistRes.statusCode, 200);
  assert.ok(anomalyHistRes.body.data.alerts.some((a) => a.id === alertId));

  // MILESTONE 4: Live Monitoring Dashboard + source separation + locality isolation
  const monOverview = await requestJson(
    'GET',
    '/api/v1/monitoring/overview',
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(monOverview.statusCode, 200);
  assert.ok(Array.isArray(monOverview.body.data.sensors));
  assert.ok(Array.isArray(monOverview.body.data.activityFeed));
  const foundMonSensor = monOverview.body.data.sensors.find((s) => s.sensorId === sensor.id);
  assert.ok(foundMonSensor && foundMonSensor.latestActualReadings.length >= 1);

  assert.equal(
    (await requestJson('GET', `/api/v1/monitoring/localities/${koramangala.id}`, null, indiraHead.tokens.accessToken))
      .statusCode,
    403
  );

  // MILESTONE 5: Nearby Community Reports + validation + privacy + locality scoping
  assert.equal(
    (await requestJson('GET', '/api/v1/incidents/nearby?latitude=91&longitude=77.64', null, ananya.tokens.accessToken))
      .statusCode,
    400
  );
  assert.equal(
    (
      await requestJson(
        'GET',
        '/api/v1/incidents/nearby?latitude=12.9781&longitude=77.6409&radiusKm=100',
        null,
        ananya.tokens.accessToken
      )
    ).statusCode,
    400
  );
  assert.equal(
    (
      await requestJson(
        'GET',
        `/api/v1/incidents/nearby?latitude=12.9279&longitude=77.6271&localityId=${koramangala.id}`,
        null,
        ananya.tokens.accessToken
      )
    ).statusCode,
    403
  );

  const nearbyRes = await requestJson(
    'GET',
    '/api/v1/incidents/nearby?latitude=12.9781&longitude=77.6409&radiusKm=5&category=PIPE_LEAK',
    null,
    ananya.tokens.accessToken
  );
  assert.equal(nearbyRes.statusCode, 200);
  const matched = nearbyRes.body.data.incidents.find((i) => i.id === incId);
  assert.ok(matched, 'Expected newly created nearby incident to be returned');
  assert.equal(matched.reporterId, undefined);
  assert.equal(matched.internalNotes, undefined);
  assert.equal(JSON.stringify(nearbyRes.body).includes('CONFIDENTIAL STAFF NOTE'), false);
});
