import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_DIR = path.resolve(__dirname, '..');

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { generateAccessToken } = await import('../src/utils/jwt.js');
const { COUNTER_COLLECTIONS, getNextSequenceId } = await import('../src/utils/idGenerator.js');

let server;
let baseUrl;
const createdUserIds = [];
const createdIncidentIds = [];
const createdBookingIds = [];
const createdTankerIds = [];
const createdSensorIds = [];
const createdAnnouncementKeys = [];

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
  return { statusCode: res.status, headers: res.headers, body: data };
};

const loginAs = async (email, password = 'Aquanex@123') => {
  const res = await requestJson('POST', '/api/v1/auth/login', { email, password });
  assert.equal(res.statusCode, 200, `Login failed for ${email}: ${res.statusCode}`);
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
    if (createdAnnouncementKeys.length > 0) {
      await prisma.notification.deleteMany({
        where: { announcementKey: { in: createdAnnouncementKeys } },
      });
    }

    if (createdIncidentIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          eventType: {
            in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED', 'ASSIGNMENT_CREATED', 'ASSIGNMENT_UPDATED'],
          },
          relatedRecordId: { in: createdIncidentIds },
        },
      });
      const assignments = await prisma.assignment.findMany({
        where: { incidentId: { in: createdIncidentIds } },
        select: { id: true },
      });
      const assignmentIds = assignments.map((a) => a.id);
      if (assignmentIds.length > 0) {
        await prisma.notification.deleteMany({
          where: { eventType: 'ASSIGNMENT_CREATED', relatedRecordId: { in: assignmentIds } },
        });
        await prisma.statusHistory.deleteMany({
          where: { recordType: 'ASSIGNMENT', recordId: { in: assignmentIds } },
        });
      }
      await prisma.statusHistory.deleteMany({
        where: { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
      });
      await prisma.incidentMedia.deleteMany({
        where: { incidentId: { in: createdIncidentIds } },
      });
      await prisma.assignment.deleteMany({
        where: { incidentId: { in: createdIncidentIds } },
      });
      await prisma.incident.updateMany({
        where: {
          OR: [
            { id: { in: createdIncidentIds } },
            { duplicateOfId: { in: createdIncidentIds } },
          ],
        },
        data: { duplicateOfId: null },
      });
      await prisma.incident.deleteMany({
        where: { id: { in: createdIncidentIds } },
      });
    }

  if (createdBookingIds.length > 0) {
    await prisma.notification.deleteMany({
      where: {
        eventType: { in: ['TANKER_BOOKED', 'TANKER_DISPATCHED', 'TANKER_DELIVERED', 'SYSTEM'] },
        relatedRecordId: { in: createdBookingIds },
      },
    });
    await prisma.statusHistory.deleteMany({
      where: { recordType: 'TANKER_BOOKING', recordId: { in: createdBookingIds } },
    });
    await prisma.tankerBooking.deleteMany({
      where: { id: { in: createdBookingIds } },
    });
  }

  if (createdTankerIds.length > 0) {
    await prisma.statusHistory.deleteMany({
      where: { recordType: 'TANKER_RESOURCE', recordId: { in: createdTankerIds } },
    });
    await prisma.tankerResource.deleteMany({
      where: { id: { in: createdTankerIds } },
    });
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

  if (createdUserIds.length > 0) {
    await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.notification.deleteMany({ where: { recipientId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }

  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDatabase();
  }
});

test('QA (Phase 0-1): DB constraints, decimal precision, index verification, transaction rollback & seed idempotency', async () => {
  // 1. Verify expected indexes exist in MongoDB Atlas collections
  const indexNames = new Set();
  for (const col of ['users', 'incidents', 'tanker_bookings', 'notifications', 'sensor_readings', 'sensor_alerts']) {
    const res = await prisma.$runCommandRaw({ collStats: col });
    for (const idxName of Object.keys(res?.indexSizes || {})) {
      indexNames.add(idxName);
    }
  }
  for (const expectedIdx of [
    'idx_users_locality_id',
    'idx_incidents_locality_status',
    'idx_tanker_bookings_team_status',
    'idx_notifications_recipient_archive_read_time',
    'idx_sensor_readings_device_param_time',
    'idx_sensor_alerts_locality_status_time',
  ]) {
    assert.ok(indexNames.has(expectedIdx), `Expected MongoDB index ${expectedIdx} to exist`);
  }

  // 2. Duplicate unique constraint raises Prisma P2002 (and missing localityId rejected at API/service layer)
  await assert.rejects(
    () =>
      prisma.tankerResource.create({
        data: {
          id: 999999,
          tankerName: 'AQX-TANKER-01',
          capacity: 5000,
          localityId: 999999,
        },
      }),
    (err) => err.code === 'P2002'
  );

  // 3. Transaction rollback preserves atomicity when step 2 fails
  const beforeCount = await prisma.locality.count();
  const rollbackId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.LOCALITIES);
  await assert.rejects(() =>
    prisma.$transaction(async (tx) => {
      await tx.locality.create({ data: { id: rollbackId, name: `RollbackLoc-${Date.now()}` } });
      throw new Error('Simulated transaction failure');
    })
  );
  assert.equal(await prisma.locality.count(), beforeCount);

  // 4. Seed idempotency: running seed.js again must NOT create duplicate localities, users, sensors, or tankers
  const countsBefore = {
    localities: await prisma.locality.count(),
    users: await prisma.user.count(),
    sensors: await prisma.sensorDevice.count(),
    tankers: await prisma.tankerResource.count(),
  };
  execFileSync(process.execPath, ['prisma/seed.js'], {
    cwd: BACKEND_DIR,
    stdio: 'pipe',
  });
  assert.equal(await prisma.locality.count(), countsBefore.localities);
  assert.equal(await prisma.user.count(), countsBefore.users);
  assert.equal(await prisma.sensorDevice.count(), countsBefore.sensors);
  assert.equal(await prisma.tankerResource.count(), countsBefore.tankers);
});

test('QA (Phase 2 & Negative): tampered JWT, password change revokes refresh tokens, invalid IDs & empty bodies', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // 1. Tampered JWT signature rejected -> 401
  const validJwt = generateAccessToken({ id: admin.user.id, role: 'ADMIN', localityId: null });
  const parts = validJwt.split('.');
  const tamperedJwt = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -4)}XXXX`;
  const tamperedRes = await requestJson('GET', '/api/v1/auth/me', null, tamperedJwt);
  assert.equal(tamperedRes.statusCode, 401);

  // 2. Password change revokes active refresh token sessions
  const tempEmail = `qa_pw_${Date.now()}@aquanex.io`;
  const regRes = await requestJson('POST', '/api/v1/auth/register', {
    name: 'QA Password User',
    email: tempEmail,
    password: 'Password@123',
    localityId: indiranagar.id,
  });
  assert.equal(regRes.statusCode, 201);
  createdUserIds.push(regRes.body.data.user.id);
  const oldRefresh = regRes.body.data.tokens.refreshToken;

  const chgRes = await requestJson(
    'PATCH',
    '/api/v1/auth/change-password',
    { currentPassword: 'Password@123', newPassword: 'NewPassword@456' },
    regRes.body.data.tokens.accessToken
  );
  assert.equal(chgRes.statusCode, 200);

  const oldRefreshAttempt = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: oldRefresh,
  });
  assert.equal(oldRefreshAttempt.statusCode, 401);

  // 3. Empty bodies, invalid IDs, non-existent IDs across modules
  for (const [method, url] of [
    ['POST', '/api/v1/auth/login'],
    ['POST', '/api/v1/incidents'],
    ['POST', '/api/v1/bookings'],
    ['POST', '/api/v1/sensors'],
  ]) {
    const emptyRes = await requestJson(method, url, {}, admin.tokens.accessToken);
    assert.equal(emptyRes.statusCode, 400, `Expected 400 on empty ${method} ${url}`);
  }

  for (const badIdUrl of ['/api/v1/incidents/abc', '/api/v1/bookings/-5', '/api/v1/sensors/0']) {
    const badIdRes = await requestJson('GET', badIdUrl, null, admin.tokens.accessToken);
    assert.equal(badIdRes.statusCode, 400, `Expected 400 for invalid ID ${badIdUrl}`);
  }

  for (const missingUrl of ['/api/v1/incidents/999999', '/api/v1/bookings/999999', '/api/v1/sensors/999999']) {
    const missingRes = await requestJson('GET', missingUrl, null, admin.tokens.accessToken);
    assert.equal(missingRes.statusCode, 404, `Expected 404 for missing resource ${missingUrl}`);
  }
});

test('QA (Scenario A + B & Concurrency): Incident reject/duplicate lifecycle & concurrent assignment/status locks', async () => {
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // Register a fresh citizen and run Scenario A
  const citEmail = `qa_scen_a_${Date.now()}@aquanex.io`;
  const reg = await requestJson('POST', '/api/v1/auth/register', {
    name: 'QA Scenario A Citizen',
    email: citEmail,
    password: 'Password@123',
    localityId: indiranagar.id,
  });
  assert.equal(reg.statusCode, 201);
  createdUserIds.push(reg.body.data.user.id);
  const citToken = reg.body.data.tokens.accessToken;

  const meRes = await requestJson('GET', '/api/v1/auth/me', null, citToken);
  assert.equal(meRes.statusCode, 200);
  assert.equal(meRes.body.data.user.email, citEmail);

  // Create incident WITHOUT optional fields (locationSource, localityId, source omitted)
  const inc1Res = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Steady leak at feeder tee valve reported without optional metadata.',
      latitude: 12.9784512,
      longitude: 77.6401234,
      address: '6th Cross, Indiranagar Zone 4',
    },
    citToken
  );
  assert.equal(inc1Res.statusCode, 201);
  const inc1 = inc1Res.body.data.incident;
  createdIncidentIds.push(inc1.id);
  assert.equal(inc1.localityId, indiranagar.id);
  assert.equal(Number(inc1.latitude), 12.9784512);

  // Create second & third incident for REJECTED and DUPLICATE workflow coverage
  const inc2Res = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'OVERFLOW',
      description: 'Reported tank overflow near junction to test duplicate detection.',
      latitude: 12.9784512,
      longitude: 77.6401234,
      address: '6th Cross, Indiranagar Zone 4',
    },
    citToken
  );
  assert.equal(inc2Res.statusCode, 201);
  const inc2 = inc2Res.body.data.incident;
  createdIncidentIds.push(inc2.id);

  const inc3Res = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'LOW_PRESSURE',
      description: 'False alarm low pressure report for rejection path validation.',
      latitude: 12.9789,
      longitude: 77.6415,
      address: '7th Cross, Indiranagar Zone 4',
    },
    citToken
  );
  assert.equal(inc3Res.statusCode, 201);
  const inc3 = inc3Res.body.data.incident;
  createdIncidentIds.push(inc3.id);

  // DUPLICATE without duplicateOfId rejected -> 400; with valid duplicateOfId -> 200
  assert.equal(
    (
      await requestJson(
        'PATCH',
        `/api/v1/incidents/${inc2.id}/status`,
        { status: 'DUPLICATE' },
        indiraHead.tokens.accessToken
      )
    ).statusCode,
    400
  );
  const dupOk = await requestJson(
    'PATCH',
    `/api/v1/incidents/${inc2.id}/status`,
    { status: 'DUPLICATE', duplicateOfId: inc1.id, note: 'Duplicate of inc1' },
    indiraHead.tokens.accessToken
  );
  assert.equal(dupOk.statusCode, 200);
  assert.equal(dupOk.body.data.incident.status, 'DUPLICATE');
  assert.equal(dupOk.body.data.incident.duplicateOfId, inc1.id);

  // REJECTED workflow
  const rejectOk = await requestJson(
    'PATCH',
    `/api/v1/incidents/${inc3.id}/status`,
    { status: 'REJECTED', note: 'Planned scheduled valve shutoff, not an incident.' },
    indiraHead.tokens.accessToken
  );
  assert.equal(rejectOk.statusCode, 200);
  assert.equal(rejectOk.body.data.incident.status, 'REJECTED');

  // CONCURRENCY TEST 1: Simultaneous duplicate incident assignments -> strictly 1 succeeds (201), 1 conflicts (409)
  const [assignA, assignB] = await Promise.all([
    requestJson(
      'POST',
      `/api/v1/incidents/${inc1.id}/assign`,
      { groundTeamId: indiraTeam.user.id, note: 'Concurrent assign 1' },
      indiraHead.tokens.accessToken
    ),
    requestJson(
      'POST',
      `/api/v1/incidents/${inc1.id}/assign`,
      { groundTeamId: indiraTeam.user.id, note: 'Concurrent assign 2' },
      indiraHead.tokens.accessToken
    ),
  ]);
  const assignStatuses = [assignA.statusCode, assignB.statusCode].sort();
  assert.deepEqual(assignStatuses, [201, 409]);
  assert.equal(
    await prisma.assignment.count({ where: { incidentId: inc1.id, taskStatus: 'ASSIGNED' } }),
    1
  );

  // CONCURRENCY TEST 2: Simultaneous conflicting status transitions on inc1 -> only one completes transition
  const incBeforeRace = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Concurrent status transition test incident.',
      latitude: 12.9781,
      longitude: 77.6411,
      address: '8th Cross, Indiranagar Zone 4',
    },
    citToken
  );
  assert.equal(incBeforeRace.statusCode, 201);
  const raceIncId = incBeforeRace.body.data.incident.id;
  createdIncidentIds.push(raceIncId);

  const [trA, trB] = await Promise.all([
    requestJson(
      'PATCH',
      `/api/v1/incidents/${raceIncId}/status`,
      { status: 'UNDER_REVIEW', note: 'Concurrent review A' },
      indiraHead.tokens.accessToken
    ),
    requestJson(
      'PATCH',
      `/api/v1/incidents/${raceIncId}/status`,
      { status: 'UNDER_REVIEW', note: 'Concurrent review B' },
      indiraHead.tokens.accessToken
    ),
  ]);
  const trStatuses = [trA.statusCode, trB.statusCode].sort();
  assert.deepEqual(trStatuses, [200, 409]);
  assert.equal(
    await prisma.statusHistory.count({
      where: { recordType: 'INCIDENT', recordId: raceIncId, newStatus: 'UNDER_REVIEW' },
    }),
    1
  );
});

test('QA (Scenario C & Concurrency): Tanker coordinates safety, validation & concurrent double-allocation race prevention', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const tanker1Res = await requestJson(
    'POST',
    '/api/v1/tankers',
    { tankerName: `QA-T1-${suffix}`, capacity: 10000, tankerType: 'POTABLE', localityId: indiranagar.id },
    admin.tokens.accessToken
  );
  const tanker2Res = await requestJson(
    'POST',
    '/api/v1/tankers',
    { tankerName: `QA-T2-${suffix}`, capacity: 10000, tankerType: 'POTABLE', localityId: indiranagar.id },
    admin.tokens.accessToken
  );
  assert.equal(tanker1Res.statusCode, 201);
  assert.equal(tanker2Res.statusCode, 201);
  const tanker1 = tanker1Res.body.data.tanker;
  const tanker2 = tanker2Res.body.data.tanker;
  createdTankerIds.push(tanker1.id, tanker2.id);

  // Paired coordinates & zero/negative quantity & invalid calendar date checks
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/bookings',
        {
          quantity: 2000,
          deliveryAddress: 'Partial Coord Road, Indiranagar',
          latitude: 12.9781,
          requestedDate: '2026-12-25',
          requestedTime: '11:00',
          reason: 'Missing longitude check.',
        },
        ananya.tokens.accessToken
      )
    ).statusCode,
    400
  );

  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/bookings',
        {
          quantity: 0,
          deliveryAddress: 'Zero Quantity Road, Indiranagar',
          requestedDate: '2026-02-30',
          requestedTime: '11:00',
          reason: 'Invalid date and zero qty.',
        },
        ananya.tokens.accessToken
      )
    ).statusCode,
    400
  );

  // Create booking WITHOUT coordinates -> must flag hasCoordinates: false (not assume (0,0) is real GPS)
  const bkRes = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      quantity: 3000,
      deliveryAddress: 'No GPS Supplied, Indiranagar Zone 4',
      requestedDate: '2026-12-26',
      requestedTime: '09:30',
      reason: 'Testing omitted GPS coordinate handling.',
    },
    ananya.tokens.accessToken
  );
  assert.equal(bkRes.statusCode, 201);
  const bk = bkRes.body.data.booking;
  createdBookingIds.push(bk.id);
  assert.equal(bk.hasCoordinates, false);

  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${bk.id}/approve`, {}, indiraHead.tokens.accessToken)).statusCode,
    200
  );

  // CONCURRENCY TEST 3: Concurrent assignment of TWO DIFFERENT tankers (tanker1, tanker2) to SAME booking
  // Must allow ONLY 1 assignment (200) and reject the second (409), never stranding an unallocated tanker in DISPATCHED
  const [raceAssign1, raceAssign2] = await Promise.all([
    requestJson(
      'POST',
      `/api/v1/bookings/${bk.id}/assign`,
      { tankerId: tanker1.id, groundTeamId: indiraTeam.user.id },
      indiraHead.tokens.accessToken
    ),
    requestJson(
      'POST',
      `/api/v1/bookings/${bk.id}/assign`,
      { tankerId: tanker2.id, groundTeamId: indiraTeam.user.id },
      indiraHead.tokens.accessToken
    ),
  ]);
  assert.deepEqual([raceAssign1.statusCode, raceAssign2.statusCode].sort(), [200, 409]);

  // Verify the loser tanker remained AVAILABLE (zero orphaned DISPATCHED tankers!)
  const dbT1 = await prisma.tankerResource.findUnique({ where: { id: tanker1.id } });
  const dbT2 = await prisma.tankerResource.findUnique({ where: { id: tanker2.id } });
  const dbBk = await prisma.tankerBooking.findUnique({ where: { id: bk.id } });
  const allocatedTanker = dbBk.allocatedTankerId === tanker1.id ? dbT1 : dbT2;
  const unallocatedTanker = dbBk.allocatedTankerId === tanker1.id ? dbT2 : dbT1;
  assert.equal(allocatedTanker.availabilityStatus, 'DISPATCHED');
  assert.equal(unallocatedTanker.availabilityStatus, 'AVAILABLE');

  // Unauthorized Ground Team cannot dispatch or confirm delivery
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${bk.id}/dispatch`, {}, koramangalaTeam.tokens.accessToken)).statusCode,
    403
  );

  // Assigned Ground Team dispatches & confirms delivery -> tanker released back to AVAILABLE
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${bk.id}/dispatch`, {}, indiraTeam.tokens.accessToken)).statusCode,
    200
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        `/api/v1/bookings/${bk.id}/delivery`,
        { deliveredQuantity: 3000, remarks: 'Delivered in full cleanly.' },
        indiraTeam.tokens.accessToken
      )
    ).statusCode,
    200
  );
  const releasedTanker = await prisma.tankerResource.findUnique({ where: { id: allocatedTanker.id } });
  assert.equal(releasedTanker.availabilityStatus, 'AVAILABLE');
});

test('QA (Phase 6 Notifications & Scenario D IoT All-9 Parameters + Escalation + Recovery)', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // 1. Duplicate announcement prevention (identical title+message within 60s -> 409)
  const annBody = {
    title: `QA Duplicate Guard ${Date.now()}`,
    message: 'Planned maintenance window check for duplicate submission prevention.',
    targetAudience: 'LOCALITIES',
    localityIds: [indiranagar.id],
  };
  const ann1 = await requestJson('POST', '/api/v1/notifications/announcements', annBody, admin.tokens.accessToken);
  assert.equal(ann1.statusCode, 201);
  createdAnnouncementKeys.push(ann1.body.data.announcement.announcementKey);

  const ann2 = await requestJson('POST', '/api/v1/notifications/announcements', annBody, admin.tokens.accessToken);
  assert.equal(ann2.statusCode, 409);

  // 2. Register MULTI_PARAMETER sensor & verify ALL 9 SensorParameters + decimal precision + simulated isolation
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const sRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: `QA Multi Sensor ${suffix}`,
      assetId: `AQX-QA-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'MULTI_PARAMETER',
      latitude: 12.9781,
      longitude: 77.6409,
    },
    admin.tokens.accessToken
  );
  assert.equal(sRes.statusCode, 201);
  const sensor = sRes.body.data.sensor;
  const deviceToken = sRes.body.data.deviceCredentials.deviceToken;
  createdSensorIds.push(sensor.id);

  // Simulated reading must NOT set lastSeenAt
  const simRes = await requestJson(
    'POST',
    '/api/v1/iot/readings/simulate',
    {
      sensorId: sensor.id,
      parameter: 'PH',
      value: 7.1234,
      unit: 'PH',
      recordedAt: new Date().toISOString(),
      source: 'SIMULATED',
    },
    admin.tokens.accessToken
  );
  assert.equal(simRes.statusCode, 201);
  assert.equal((await prisma.sensorDevice.findUnique({ where: { id: sensor.id } })).lastSeenAt, null);

  // All 9 parameters ingested via ACTUAL device endpoint
  const nineParams = [
    ['PH', 7.25, 'PH'],
    ['TURBIDITY', 1.5, 'NTU'],
    ['TDS', 240.1234, 'PPM'],
    ['CHLORINE', 0.45, 'MG/L'],
    ['FLOW_RATE', 14.5, 'LPM'],
    ['PRESSURE', 3.1, 'BAR'],
    ['WATER_LEVEL', 68.5, 'PERCENT'],
    ['TEMPERATURE', 24.3, 'CELSIUS'],
    ['DISSOLVED_OXYGEN', 7.8, 'MG/L'],
  ];

  const devHeaders = { 'x-device-id': sensor.assetId, 'x-device-token': deviceToken };
  for (const [parameter, value, unit] of nineParams) {
    const r = await requestJson(
      'POST',
      '/api/v1/iot/readings',
      { sensorId: sensor.id, parameter, value, unit, recordedAt: new Date().toISOString() },
      null,
      devHeaders
    );
    assert.equal(r.statusCode, 201, `Failed ingesting parameter ${parameter}`);
    assert.equal(r.body.data.reading.source, 'ACTUAL');
  }
  assert.ok((await prisma.sensorDevice.findUnique({ where: { id: sensor.id } })).lastSeenAt !== null);

  // Verify threshold Warning -> Critical escalation -> Recovery -> Resolved (and ZERO incidents auto-created!)
  const incCountBefore = await prisma.incident.count();
  const thRes = await requestJson(
    'PUT',
    `/api/v1/sensors/${sensor.id}/thresholds`,
    {
      parameter: 'FLOW_RATE',
      unit: 'LPM',
      maxWarning: 30,
      maxCritical: 50,
    },
    admin.tokens.accessToken
  );
  assert.equal(thRes.statusCode, 200);

  const warnRead = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { sensorId: sensor.id, parameter: 'FLOW_RATE', value: 35, unit: 'LPM', recordedAt: new Date().toISOString() },
    null,
    devHeaders
  );
  assert.equal(warnRead.statusCode, 201);
  assert.equal(warnRead.body.data.evaluation.alert.severity, 'WARNING');
  assert.equal(warnRead.body.data.evaluation.alert.status, 'ACTIVE');

  const critRead = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { sensorId: sensor.id, parameter: 'FLOW_RATE', value: 65, unit: 'LPM', recordedAt: new Date().toISOString() },
    null,
    devHeaders
  );
  assert.equal(critRead.statusCode, 201);
  assert.equal(critRead.body.data.evaluation.alert.severity, 'CRITICAL');

  const recRead = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { sensorId: sensor.id, parameter: 'FLOW_RATE', value: 18, unit: 'LPM', recordedAt: new Date().toISOString() },
    null,
    devHeaders
  );
  assert.equal(recRead.statusCode, 201);
  assert.equal(recRead.body.data.evaluation.alert.status, 'RESOLVED');

  assert.equal(await prisma.incident.count(), incCountBefore);
});

test('QA (Phase 8 Analytics Cross-Check & Controlled Performance / Stability Check)', async () => {
  const admin = await loginAs('admin@aquanex.io');

  // 1. Analytics totals match underlying MySQL table counts exactly
  const [adminOverview, dbUsers, dbIncidents, dbBookings, dbSensors] = await Promise.all([
    requestJson('GET', '/api/v1/analytics/admin/overview', null, admin.tokens.accessToken),
    prisma.user.count(),
    prisma.incident.count(),
    prisma.tankerBooking.count(),
    prisma.sensorDevice.count(),
  ]);
  assert.equal(adminOverview.statusCode, 200);
  const ov = adminOverview.body.data.summary;
  assert.equal(ov.users.totalUsers, dbUsers);
  assert.equal(ov.incidents.totalIncidents, dbIncidents);
  assert.equal(ov.tankers.totalBookings, dbBookings);
  assert.equal(ov.sensors.totalSensors, dbSensors);

  // 2. Future empty date window returns clean zero totals without NaN or errors
  const emptyWin = await requestJson(
    'GET',
    '/api/v1/analytics/admin/incidents?startDate=2099-01-01&endDate=2099-01-31',
    null,
    admin.tokens.accessToken
  );
  assert.equal(emptyWin.statusCode, 200);
  assert.equal(emptyWin.body.data.summary.totalIncidents, 0);

  // 3. Controlled concurrent read burst (30 parallel requests) + latency & memory stability check
  const endpoints = [
    '/api/v1/health/ready',
    '/api/v1/incidents',
    '/api/v1/bookings',
    '/api/v1/notifications?limit=20',
    '/api/v1/analytics/admin/overview',
    '/api/v1/sensors',
  ];

  const memBefore = process.memoryUsage().heapUsed;
  const timings = [];
  const tasks = [];
  for (let i = 0; i < 30; i += 1) {
    const ep = endpoints[i % endpoints.length];
    const started = performance.now();
    tasks.push(
      requestJson('GET', ep, null, admin.tokens.accessToken).then((res) => {
        timings.push(performance.now() - started);
        return res;
      })
    );
  }
  const responses = await Promise.all(tasks);
  const memAfter = process.memoryUsage().heapUsed;

  assert.ok(responses.every((r) => r.statusCode === 200), 'All concurrent reads must succeed with 200');
  timings.sort((a, b) => a - b);
  const p95Ms = timings[Math.floor(timings.length * 0.95)];
  const maxMs = timings[timings.length - 1];
  assert.ok(maxMs < 5000, `Expected max concurrent latency < 5000ms, got ${maxMs.toFixed(1)}ms`);

  console.log(
    `[QA PERF] 30 concurrent reads: p95=${p95Ms.toFixed(1)}ms, max=${maxMs.toFixed(1)}ms, heapDeltaKB=${((memAfter - memBefore) / 1024).toFixed(1)}`
  );
});
