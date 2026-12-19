import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { computePeriodComparison } = await import('../src/services/analytics.helpers.js');

let server;
let baseUrl;
const createdSensorIds = [];
const createdIncidentIds = [];
const createdBookingIds = [];

const requestJson = async (method, urlPath, body = null, token = null) => {
  const headers = {};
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
  if (createdIncidentIds.length > 0) {
    const assignments = await prisma.assignment.findMany({
      where: { incidentId: { in: createdIncidentIds } },
      select: { id: true },
    });
    const assignmentIds = assignments.map((a) => a.id);

    await prisma.statusHistory.deleteMany({
      where: {
        OR: [
          { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
          ...(assignmentIds.length > 0
            ? [{ recordType: 'ASSIGNMENT', recordId: { in: assignmentIds } }]
            : []),
        ],
      },
    });
    await prisma.notification.deleteMany({
      where: {
        OR: [
          {
            eventType: { in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED', 'ASSIGNMENT_UPDATED'] },
            relatedRecordId: { in: createdIncidentIds },
          },
          ...(assignmentIds.length > 0
            ? [{ eventType: 'ASSIGNMENT_CREATED', relatedRecordId: { in: assignmentIds } }]
            : []),
        ],
      },
    });
    await prisma.incidentMedia.deleteMany({ where: { incidentId: { in: createdIncidentIds } } });
    await prisma.assignment.deleteMany({ where: { incidentId: { in: createdIncidentIds } } });
    await prisma.incident.deleteMany({ where: { id: { in: createdIncidentIds } } });
  }

  if (createdBookingIds.length > 0) {
    await prisma.statusHistory.deleteMany({
      where: { recordType: 'TANKER_BOOKING', recordId: { in: createdBookingIds } },
    });
    await prisma.notification.deleteMany({
      where: {
        eventType: { in: ['TANKER_BOOKED', 'TANKER_DISPATCHED', 'TANKER_DELIVERED', 'SYSTEM'] },
        relatedRecordId: { in: createdBookingIds },
      },
    });
    await prisma.tankerBooking.deleteMany({ where: { id: { in: createdBookingIds } } });
  }

  if (createdSensorIds.length > 0) {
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

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

test('Phase 8 (1-7, 20-38): Admin analytics, unit/source separation, trends, empty sets & DB accuracy', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const token = admin.tokens.accessToken;
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const suffix = Date.now();

  // Seed isolated sensor with mixed units (LPM vs M3/H) & ACTUAL vs SIMULATED readings + alert
  const sRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: `Analytics Flow Node ${suffix}`,
      assetId: `AQX-ANL-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_FLOW',
      latitude: 12.978,
      longitude: 77.641,
      defaultUnit: 'LPM',
    },
    token
  );
  assert.equal(sRes.statusCode, 201);
  const sensor = sRes.body.data.sensor;
  const devToken = sRes.body.data.deviceCredentials.deviceToken;
  createdSensorIds.push(sensor.id);

  await requestJson(
    'PUT',
    `/api/v1/sensors/${sensor.id}/thresholds`,
    { parameter: 'FLOW_RATE', unit: 'LPM', minWarning: 2, maxWarning: 50, maxCritical: 80 },
    token
  );

  // Register second sensor in M3/H for unit-separation verification
  const s2Res = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: `Analytics M3H Node ${suffix}`,
      assetId: `AQX-ANL-M3H-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_FLOW',
      latitude: 12.9781,
      longitude: 77.6411,
      defaultUnit: 'M3/H',
    },
    token
  );
  assert.equal(s2Res.statusCode, 201);
  const sensorM3H = s2Res.body.data.sensor;
  createdSensorIds.push(sensorM3H.id);

  // Submit 1 ACTUAL LPM reading (normal), 1 ACTUAL LPM reading (warning), and 1 SIMULATED M3/H reading
  const nowIso = new Date().toISOString();
  const r1 = await fetch(`${baseUrl}/api/v1/iot/readings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-device-id': sensor.assetId,
      'x-device-token': devToken,
    },
    body: JSON.stringify({ parameter: 'FLOW_RATE', value: 15, unit: 'LPM', recordedAt: nowIso, source: 'ACTUAL' }),
  });
  assert.equal(r1.status, 201);
  const r2 = await fetch(`${baseUrl}/api/v1/iot/readings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-device-id': sensor.assetId,
      'x-device-token': devToken,
    },
    body: JSON.stringify({ parameter: 'FLOW_RATE', value: 65, unit: 'LPM', recordedAt: nowIso, source: 'ACTUAL' }),
  });
  assert.equal(r2.status, 201);
  const r3 = await requestJson(
    'POST',
    '/api/v1/iot/readings/simulate',
    { sensorId: sensorM3H.id, parameter: 'FLOW_RATE', value: 3.6, unit: 'M3/H', recordedAt: nowIso, source: 'SIMULATED' },
    token
  );
  assert.equal(r3.statusCode, 201);

  // 1 & 38. Admin overview matches underlying DB counts
  const overviewRes = await requestJson('GET', '/api/v1/analytics/admin/overview', null, token);
  assert.equal(overviewRes.statusCode, 200);
  const ov = overviewRes.body.data.summary;
  assert.equal(ov.users.totalUsers, await prisma.user.count());
  assert.equal(ov.totalLocalities, await prisma.locality.count());
  assert.equal(ov.incidents.totalIncidents, await prisma.incident.count());
  assert.equal(ov.tankers.totalBookings, await prisma.tankerBooking.count());
  assert.equal(ov.sensors.totalSensors, await prisma.sensorDevice.count());
  assert.equal(ov.alerts.totalAlerts, await prisma.sensorAlert.count());

  // 2 & 34. Admin incidents analytics & pagination
  const incRes = await requestJson('GET', '/api/v1/analytics/admin/incidents?page=1&limit=1', null, token);
  assert.equal(incRes.statusCode, 200);
  assert.equal(incRes.body.data.pagination.limit, 1);
  assert.ok(incRes.body.data.recentIncidents.length <= 1);
  assert.ok(Array.isArray(incRes.body.data.charts.reportedOverTime.labels));

  // 3. Admin tankers analytics (verifies deliveredQuantity limitation is honestly reported)
  const tankRes = await requestJson('GET', '/api/v1/analytics/admin/tankers', null, token);
  assert.equal(tankRes.statusCode, 200);
  assert.equal(tankRes.body.data.bookings.actualDeliveredQuantity.available, false);

  // 4, 5, 20-25. Sensor & water analytics separate ACTUAL vs SIMULATED and LPM vs M3/H
  const waterAllRes = await requestJson(
    'GET',
    `/api/v1/analytics/admin/water?localityId=${indiranagar.id}&source=ALL`,
    null,
    token
  );
  assert.equal(waterAllRes.statusCode, 200);
  const flowEntries = waterAllRes.body.data.waterMonitoring.waterFlow;
  assert.ok(flowEntries.some((e) => e.unit === 'LPM' && e.source === 'ACTUAL'));
  assert.ok(flowEntries.some((e) => e.unit === 'M3/H' && e.source === 'SIMULATED'));

  const waterActualOnly = await requestJson(
    'GET',
    `/api/v1/analytics/admin/water?localityId=${indiranagar.id}&source=ACTUAL`,
    null,
    token
  );
  assert.equal(waterActualOnly.statusCode, 200);
  assert.ok(
    waterActualOnly.body.data.waterMonitoring.waterFlow.every((e) => e.source === 'ACTUAL')
  );

  const waterSimOnly = await requestJson(
    'GET',
    `/api/v1/analytics/admin/water?localityId=${indiranagar.id}&source=SIMULATED`,
    null,
    token
  );
  assert.equal(waterSimOnly.statusCode, 200);
  assert.ok(
    waterSimOnly.body.data.waterMonitoring.waterFlow.every((e) => e.isSimulated === true)
  );

  const sensorRes = await requestJson('GET', '/api/v1/analytics/admin/sensors', null, token);
  assert.equal(sensorRes.statusCode, 200);
  assert.equal(
    sensorRes.body.data.readings.sourceBreakdown.actualReadings,
    await prisma.sensorReading.count({ where: { source: 'ACTUAL' } })
  );
  assert.equal(
    sensorRes.body.data.readings.sourceBreakdown.simulatedReadings,
    await prisma.sensorReading.count({ where: { source: { in: ['SIMULATED', 'SIMULATOR'] } } })
  );

  // 6. Locality comparison
  const locCompRes = await requestJson('GET', '/api/v1/analytics/admin/localities', null, token);
  assert.equal(locCompRes.statusCode, 200);
  assert.equal(locCompRes.body.data.localities.length, await prisma.locality.count());

  // 26-32. Daily, Weekly, Monthly, Custom trends & zero-division safety
  for (const period of ['DAILY', 'WEEKLY', 'MONTHLY']) {
    const tRes = await requestJson('GET', `/api/v1/analytics/admin/trends?period=${period}`, null, token);
    assert.equal(tRes.statusCode, 200);
    assert.equal(tRes.body.data.period, period);
    assert.equal(tRes.body.data.timezone, 'UTC');
  }

  const today = new Date().toISOString().slice(0, 10);
  const customTrend = await requestJson(
    'GET',
    `/api/v1/analytics/admin/trends?startDate=${today}&endDate=${today}`,
    null,
    token
  );
  assert.equal(customTrend.statusCode, 200);
  assert.equal(customTrend.body.data.period, 'CUSTOM');

  const zeroCase1 = computePeriodComparison(5, 0);
  assert.equal(zeroCase1.difference, 5);
  assert.equal(zeroCase1.percentageChange, null);
  const zeroCase2 = computePeriodComparison(0, 0);
  assert.equal(zeroCase2.percentageChange, 0);

  // 33. Empty dataset (far future date range) returns valid zeroed response
  const emptyRes = await requestJson(
    'GET',
    '/api/v1/analytics/admin/incidents?startDate=2099-01-01&endDate=2099-01-31',
    null,
    token
  );
  assert.equal(emptyRes.statusCode, 200);
  assert.equal(emptyRes.body.data.summary.totalIncidents, 0);

  // 35 & 36. Invalid filters -> 400; unauthorized -> 401
  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/admin/incidents?startDate=2026-12-31&endDate=2026-12-01', null, token)).statusCode,
    400
  );
  assert.equal((await requestJson('GET', '/api/v1/analytics/admin/overview')).statusCode, 401);
});

test('Phase 8 (8-19): Locality Head, Ground Team, and Citizen role dashboards & strict data isolation', async () => {
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });

  // 8-12. Locality Head analytics scoped to own locality; other locality & admin routes blocked -> 403
  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/admin/overview', null, indiraHead.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('GET', `/api/v1/analytics/locality/overview?localityId=${koramangala.id}`, null, indiraHead.tokens.accessToken)).statusCode,
    403
  );

  const headOv = await requestJson('GET', '/api/v1/analytics/locality/overview', null, indiraHead.tokens.accessToken);
  assert.equal(headOv.statusCode, 200);
  assert.deepEqual(headOv.body.data.localityIds, [indiranagar.id]);

  const headInc = await requestJson('GET', '/api/v1/analytics/locality/incidents', null, indiraHead.tokens.accessToken);
  assert.equal(headInc.statusCode, 200);
  assert.equal(
    headInc.body.data.summary.totalIncidents,
    await prisma.incident.count({ where: { localityId: indiranagar.id } })
  );

  const headTank = await requestJson('GET', '/api/v1/analytics/locality/tankers', null, indiraHead.tokens.accessToken);
  assert.equal(headTank.statusCode, 200);
  assert.equal(
    headTank.body.data.bookings.totalBookings,
    await prisma.tankerBooking.count({ where: { localityId: indiranagar.id } })
  );

  const headSens = await requestJson('GET', '/api/v1/analytics/locality/sensors', null, indiraHead.tokens.accessToken);
  assert.equal(headSens.statusCode, 200);
  assert.equal(
    headSens.body.data.sensors.totalSensors,
    await prisma.sensorDevice.count({ where: { localityId: indiranagar.id } })
  );

  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/locality/water', null, indiraHead.tokens.accessToken)).statusCode,
    200
  );
  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/locality/trends', null, indiraHead.tokens.accessToken)).statusCode,
    200
  );

  // 13-15. Ground Team dashboard: strictly own assignments, deliveries & performance
  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/locality/overview', null, indiraTeam.tokens.accessToken)).statusCode,
    403
  );
  const gtOv = await requestJson('GET', '/api/v1/analytics/ground-team/overview', null, indiraTeam.tokens.accessToken);
  assert.equal(gtOv.statusCode, 200);
  assert.equal(
    gtOv.body.data.summary.assignments.totalTasks,
    await prisma.assignment.count({ where: { groundTeamId: indiraTeam.user.id } })
  );

  const gtAssign = await requestJson('GET', '/api/v1/analytics/ground-team/assignments', null, indiraTeam.tokens.accessToken);
  assert.equal(gtAssign.statusCode, 200);

  const gtPerf = await requestJson('GET', '/api/v1/analytics/ground-team/performance', null, indiraTeam.tokens.accessToken);
  assert.equal(gtPerf.statusCode, 200);
  assert.equal(
    gtPerf.body.data.performance.completedAssignments,
    await prisma.assignment.count({ where: { groundTeamId: indiraTeam.user.id, taskStatus: 'COMPLETED' } })
  );

  const gtDeliv = await requestJson('GET', '/api/v1/analytics/ground-team/deliveries', null, indiraTeam.tokens.accessToken);
  assert.equal(gtDeliv.statusCode, 200);
  assert.equal(
    gtDeliv.body.data.pagination.total,
    await prisma.tankerBooking.count({ where: { assignedGroundTeamId: indiraTeam.user.id } })
  );

  // 16-19. Citizen dashboard: strictly personal incidents/bookings + safe locality water summary
  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/ground-team/overview', null, ananya.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('GET', '/api/v1/analytics/admin/localities', null, ananya.tokens.accessToken)).statusCode,
    403
  );

  // Create one personal incident for Karthik and verify Ananya does NOT see it
  const karthikIncRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Karthik private incident for Phase 8 isolation check.',
      latitude: 12.985,
      longitude: 77.736,
      address: 'Whitefield Main Road',
    },
    karthik.tokens.accessToken
  );
  assert.equal(karthikIncRes.statusCode, 201);
  createdIncidentIds.push(karthikIncRes.body.data.incident.id);

  const ananyaOv = await requestJson('GET', '/api/v1/analytics/citizen/overview', null, ananya.tokens.accessToken);
  assert.equal(ananyaOv.statusCode, 200);
  assert.equal(
    ananyaOv.body.data.summary.incidents.total,
    await prisma.incident.count({ where: { reporterId: ananya.user.id } })
  );

  const ananyaInc = await requestJson('GET', '/api/v1/analytics/citizen/incidents', null, ananya.tokens.accessToken);
  assert.equal(ananyaInc.statusCode, 200);
  assert.ok(!ananyaInc.body.data.incidents.some((i) => i.id === karthikIncRes.body.data.incident.id));
  assert.equal(ananyaInc.body.data.incidents[0]?.internalNotes, undefined);

  const ananyaBk = await requestJson('GET', '/api/v1/analytics/citizen/bookings', null, ananya.tokens.accessToken);
  assert.equal(ananyaBk.statusCode, 200);
  assert.equal(
    ananyaBk.body.data.pagination.total,
    await prisma.tankerBooking.count({ where: { citizenId: ananya.user.id } })
  );

  // Citizen locality water summary: own locality allowed, other locality blocked -> 403, no credentials exposed
  assert.equal(
    (await requestJson('GET', `/api/v1/analytics/citizen/locality-water?localityId=${koramangala.id}`, null, ananya.tokens.accessToken)).statusCode,
    403
  );
  const ananyaWater = await requestJson(
    'GET',
    '/api/v1/analytics/citizen/locality-water',
    null,
    ananya.tokens.accessToken
  );
  assert.equal(ananyaWater.statusCode, 200);
  assert.equal(ananyaWater.body.data.locality.id, indiranagar.id);
  const serialized = JSON.stringify(ananyaWater.body);
  assert.ok(!serialized.includes('deviceTokenHash'));
  assert.ok(!serialized.includes('acknowledgedBy'));
});
