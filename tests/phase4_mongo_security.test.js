import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, runTransaction, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { env } = await import('../src/config/env.js');
const { COUNTER_COLLECTIONS, getNextSequenceId } = await import('../src/utils/idGenerator.js');
const { mintGeminiLiveEphemeralToken } = await import('../src/modules/voiceAssistant/voiceSession.service.js');

let server;
let baseUrl;
const createdUserIds = [];
const createdIncidentIds = [];
const createdBookingIds = [];
const createdSensorIds = [];
const createdConversationIds = [];

const requestJson = async (method, urlPath, body = null, token = null, extraHeaders = {}) => {
  const headers = { ...extraHeaders };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== null && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body === null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { statusCode: res.status, headers: res.headers, body: parsed };
};

const loginAs = async (email, password = 'Aquanex@123') => {
  const res = await requestJson('POST', '/api/v1/auth/login', { email, password });
  assert.equal(res.statusCode, 200, `Login failed for ${email}`);
  return res.body.data;
};

const signDeviceHeaders = (assetId, deviceToken, body, timestampSec = Math.floor(Date.now() / 1000)) => {
  const nonce = crypto.randomUUID();
  const signature = crypto
    .createHmac('sha256', deviceToken)
    .update(`${timestampSec}.${nonce}.${JSON.stringify(body)}`)
    .digest('hex');

  return {
    'x-device-id': assetId,
    'x-device-token': deviceToken,
    'x-device-timestamp': String(timestampSec),
    'x-device-nonce': nonce,
    'x-device-signature': signature,
  };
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
    if (createdConversationIds.length > 0) {
      await prisma.voiceMessage.deleteMany({ where: { conversationId: { in: createdConversationIds } } });
      await prisma.voiceConversation.deleteMany({ where: { id: { in: createdConversationIds } } });
    }
    if (createdIncidentIds.length > 0) {
      const assignments = await prisma.assignment.findMany({
        where: { incidentId: { in: createdIncidentIds } },
        select: { id: true },
      });
      const assignIds = assignments.map((a) => a.id);
      if (assignIds.length > 0) {
        await prisma.notification.deleteMany({
          where: { eventType: 'ASSIGNMENT_CREATED', relatedRecordId: { in: assignIds } },
        });
        await prisma.statusHistory.deleteMany({
          where: { recordType: 'ASSIGNMENT', recordId: { in: assignIds } },
        });
      }
      await prisma.notification.deleteMany({
        where: {
          eventType: { in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED', 'ASSIGNMENT_UPDATED'] },
          relatedRecordId: { in: createdIncidentIds },
        },
      });
      await prisma.statusHistory.deleteMany({
        where: { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
      });
      await prisma.incident.updateMany({
        where: { OR: [{ id: { in: createdIncidentIds } }, { duplicateOfId: { in: createdIncidentIds } }] },
        data: { duplicateOfId: null },
      });
      await prisma.assignment.deleteMany({ where: { incidentId: { in: createdIncidentIds } } });
      await prisma.incident.deleteMany({ where: { id: { in: createdIncidentIds } } });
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
      await prisma.tankerBooking.deleteMany({ where: { id: { in: createdBookingIds } } });
    }
    if (createdSensorIds.length > 0) {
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

test('Phase 4.1: Transaction reliability, concurrency locks, duplicate booking/incident prevention, sensor idempotency & P2034 retry', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // 1. P2034 retry simulation in runTransaction
  let p2034Attempts = 0;
  const retryResult = await runTransaction(async () => {
    p2034Attempts += 1;
    if (p2034Attempts < 3) {
      const err = new Error('Simulated transient write conflict');
      err.code = 'P2034';
      throw err;
    }
    return 'committed-on-attempt-3';
  });
  assert.equal(p2034Attempts, 3);
  assert.equal(retryResult, 'committed-on-attempt-3');

  // 2. Rollback leaves zero orphan documents
  const beforeCount = await prisma.locality.count();
  const rollbackId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.LOCALITIES);
  await assert.rejects(() =>
    runTransaction(async (tx) => {
      await tx.locality.create({ data: { id: rollbackId, name: `P4-Rollback-${Date.now()}` } });
      throw new Error('Intentional abort');
    })
  );
  assert.equal(await prisma.locality.count(), beforeCount);

  // 3. Simultaneous identical tanker bookings -> strictly 1 succeeds (201), others conflict (409)
  const slotBody = {
    tankerType: 'POTABLE',
    quantity: 3500,
    deliveryAddress: `Concurrent Slot #${Date.now()}, Indiranagar`,
    latitude: 12.9782,
    longitude: 77.6411,
    requestedDate: '2026-12-28',
    requestedTime: '14:00',
    reason: 'Concurrent duplicate booking protection test',
  };
  const [bk1, bk2] = await Promise.all([
    requestJson('POST', '/api/v1/bookings', slotBody, ananya.tokens.accessToken),
    requestJson('POST', '/api/v1/bookings', slotBody, ananya.tokens.accessToken),
  ]);
  assert.deepEqual([bk1.statusCode, bk2.statusCode].sort(), [201, 409]);
  const wonBooking = bk1.statusCode === 201 ? bk1.body.data.booking : bk2.body.data.booking;
  createdBookingIds.push(wonBooking.id);

  // 4. Concurrent incident creation -> unique integer IDs with zero collisions
  const parallelIncReqs = Array.from({ length: 6 }, (_, idx) =>
    requestJson(
      'POST',
      '/api/v1/incidents',
      {
        category: 'PIPE_LEAK',
        description: `Concurrent incident creation #${idx} (${Date.now()})`,
        latitude: 12.978 + idx * 0.0001,
        longitude: 77.641,
        address: `Cross ${idx + 1}, Indiranagar`,
        localityId: indiranagar.id,
      },
      ananya.tokens.accessToken
    )
  );
  const parallelIncRes = await Promise.all(parallelIncReqs);
  for (const r of parallelIncRes) {
    assert.equal(r.statusCode, 201);
    createdIncidentIds.push(r.body.data.incident.id);
  }
  const incIdsSet = new Set(parallelIncRes.map((r) => r.body.data.incident.id));
  assert.equal(incIdsSet.size, 6);

  // 5. Concurrent assignment attempts on same incident -> strictly 1 succeeds (201), 2 rejected (409)
  const targetIncId = parallelIncRes[0].body.data.incident.id;
  const assignReqs = [1, 2, 3].map(() =>
    requestJson(
      'POST',
      `/api/v1/incidents/${targetIncId}/assign`,
      { groundTeamId: indiraTeam.user.id, priority: 'HIGH' },
      indiraHead.tokens.accessToken
    )
  );
  const assignRes = await Promise.all(assignReqs);
  assert.deepEqual(assignRes.map((r) => r.statusCode).sort(), [201, 409, 409]);
  assert.equal(await prisma.assignment.count({ where: { incidentId: targetIncId, taskStatus: 'ASSIGNED' } }), 1);

  // 6. Concurrent status updates on same incident -> strictly 1 wins (200), others 409
  const statusTargetId = parallelIncRes[1].body.data.incident.id;
  const statusRes = await Promise.all(
    [1, 2, 3].map(() =>
      requestJson(
        'PATCH',
        `/api/v1/incidents/${statusTargetId}/status`,
        { status: 'UNDER_REVIEW', note: 'Concurrent triage' },
        indiraHead.tokens.accessToken
      )
    )
  );
  assert.deepEqual(statusRes.map((r) => r.statusCode).sort(), [200, 409, 409]);

  // 7. Duplicate incident validation & marking
  assert.equal(
    (
      await requestJson(
        'PATCH',
        `/api/v1/incidents/${statusTargetId}/status`,
        { status: 'DUPLICATE', duplicateOfId: statusTargetId },
        indiraHead.tokens.accessToken
      )
    ).statusCode,
    400
  );
  assert.equal(
    (
      await requestJson(
        'PATCH',
        `/api/v1/incidents/${statusTargetId}/status`,
        { status: 'DUPLICATE', duplicateOfId: targetIncId },
        indiraHead.tokens.accessToken
      )
    ).statusCode,
    200
  );

  // 8. Concurrent sensor idempotency race -> single reading stored
  const sensRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: `P4 Idem Sensor ${Date.now()}`,
      assetId: `AQX-P4-${Date.now()}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_QUALITY',
      deviceStatus: 'ACTIVE',
      latitude: 12.9781,
      longitude: 77.6409,
    },
    admin.tokens.accessToken
  );
  assert.equal(sensRes.statusCode, 201);
  const { sensor, deviceCredentials } = sensRes.body.data;
  createdSensorIds.push(sensor.id);

  const idk = `p4-race-idk-${Date.now()}`;
  const bodyObj = { parameter: 'PH', value: 7.45, unit: 'pH', recordedAt: new Date().toISOString(), idempotencyKey: idk };
  const raceReadings = await Promise.all(
    [1, 2, 3].map(() =>
      requestJson('POST', '/api/v1/iot/readings', bodyObj, null, signDeviceHeaders(deviceCredentials.assetId, deviceCredentials.deviceToken, bodyObj))
    )
  );
  assert.equal(raceReadings.every((r) => [200, 201].includes(r.statusCode)), true);
  assert.equal(await prisma.sensorReading.count({ where: { idempotencyKey: idk } }), 1);
});

test('Phase 4.2 & 4.3: Authentication security, token expiration, password hash protection & 4-role RBAC', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');

  // Verify expired JWT rejected -> 401
  const expiredAccess = jwt.sign(
    { sub: ananya.user.id, role: 'CITIZEN', localityId: ananya.user.localityId, type: 'access' },
    env.jwtAccessSecret,
    { expiresIn: -10 }
  );
  assert.equal((await requestJson('GET', '/api/v1/auth/me', null, expiredAccess)).statusCode, 401);

  // Verify refresh token cannot be used as access token -> 401
  assert.equal((await requestJson('GET', '/api/v1/auth/me', null, ananya.tokens.refreshToken)).statusCode, 401);

  // Verify expired refresh session in MongoDB is rejected -> 401
  const tempEmail = `p4.auth.${Date.now()}@aquanex.io`;
  const reg = await requestJson('POST', '/api/v1/auth/register', {
    name: 'P4 Auth Temp',
    email: tempEmail,
    password: 'Password123',
  });
  assert.equal(reg.statusCode, 201);
  createdUserIds.push(reg.body.data.user.id);

  // Check bcrypt hash in MongoDB & verify passwordHash never leaks
  const dbUser = await prisma.user.findUnique({ where: { id: reg.body.data.user.id } });
  assert.match(dbUser.passwordHash, /^\$2[aby]\$/);
  assert.equal(reg.body.data.user.passwordHash, undefined);
  const meRes = await requestJson('GET', '/api/v1/auth/me', null, reg.body.data.tokens.accessToken);
  assert.equal(meRes.body.data.user.passwordHash, undefined);

  // Force expire refresh tokens in DB -> refresh must return 401
  await prisma.refreshToken.updateMany({
    where: { userId: dbUser.id },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });
  assert.equal(
    (await requestJson('POST', '/api/v1/auth/refresh', { refreshToken: reg.body.data.tokens.refreshToken })).statusCode,
    401
  );

  // 4-Role RBAC isolation checks
  assert.equal((await requestJson('GET', '/api/v1/analytics/admin/overview', null, ananya.tokens.accessToken)).statusCode, 403);
  assert.equal((await requestJson('GET', '/api/v1/analytics/admin/overview', null, koramangalaTeam.tokens.accessToken)).statusCode, 403);
  assert.equal((await requestJson('GET', '/api/v1/analytics/admin/overview', null, indiraHead.tokens.accessToken)).statusCode, 403);
  assert.equal((await requestJson('GET', '/api/v1/analytics/admin/overview', null, admin.tokens.accessToken)).statusCode, 200);
  assert.equal((await requestJson('GET', '/api/v1/users/localities/2/members', null, indiraHead.tokens.accessToken)).statusCode, 403);
  assert.equal((await requestJson('GET', '/api/v1/assignments/1', null, koramangalaTeam.tokens.accessToken)).statusCode, 403);
});

test('Phase 4.4: Gemini Live voice security (ephemeral single-use token, TTL, secret isolation, confirmation gates & RBAC)', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');
  const fakeApiKey = 'AIzaFAKE_BACKEND_ONLY_KEY_DO_NOT_EXPOSE';

  let capturedRequest = null;
  const mockFetch = async (url, init) => {
    capturedRequest = { url, body: JSON.parse(init.body) };
    return new Response(
      JSON.stringify({ name: 'auth_tokens/mock-ephemeral-single-use-123', expireTime: '2026-12-18T19:00:00.000Z' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const mintResult = await mintGeminiLiveEphemeralToken({
    user: ananya.user,
    language: 'en',
    fetchFn: mockFetch,
    apiKey: fakeApiKey,
  });

  assert.equal(mintResult.available, true);
  assert.equal(capturedRequest.body.uses, 1);
  assert.ok(capturedRequest.body.expireTime);
  assert.ok(capturedRequest.body.newSessionExpireTime);
  assert.equal(JSON.stringify(mintResult).includes(fakeApiKey), false);
  assert.match(mintResult.ephemeralToken, /^auth_tokens\//);

  // Create session -> check role tool restriction & confirmation gate
  const sessRes = await requestJson('POST', '/api/v1/voice/sessions', { language: 'en' }, ananya.tokens.accessToken);
  assert.equal(sessRes.statusCode, 201);
  const convId = sessRes.body.data.conversation.id;
  createdConversationIds.push(convId);

  // Sensitive key never leaked in response
  assert.equal(JSON.stringify(sessRes.body).includes(env.ai.geminiApiKey || 'DUMMY_NEVER_EMPTY'), false);

  // Unconfirmed write tool -> 400 confirmation gate
  const unconfirmed = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      conversationId: convId,
      toolName: 'createTankerBooking',
      confirmed: false,
      args: {
        tankerType: 'POTABLE',
        quantity: 2000,
        deliveryAddress: '100 Feet Road, Indiranagar',
        requestedDate: '2026-12-29',
        requestedTime: '10:00',
        reason: 'Low pressure testing',
      },
    },
    ananya.tokens.accessToken
  );
  assert.equal(unconfirmed.statusCode, 400);

  // Confirmed tanker booking executes cleanly
  const confirmed = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      conversationId: convId,
      toolName: 'createTankerBooking',
      confirmed: true,
      args: {
        tankerType: 'POTABLE',
        quantity: 2000,
        deliveryAddress: `Voice Confirmed #${Date.now()}`,
        requestedDate: '2026-12-29',
        requestedTime: '10:00',
        reason: 'Voice booking confirmation test',
      },
    },
    ananya.tokens.accessToken
  );
  assert.equal(confirmed.statusCode, 200);
  createdBookingIds.push(confirmed.body.data.result.id);

  // Role-restricted voice tool rejected -> 403
  const forbiddenTool = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { conversationId: convId, toolName: 'get_active_sensor_alerts', args: {} },
    ananya.tokens.accessToken
  );
  assert.equal(forbiddenTool.statusCode, 403);

  // Cross-user conversation hijacking blocked -> 403
  const hijack = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { conversationId: convId, toolName: 'getMyComplaints', args: {} },
    koramangalaTeam.tokens.accessToken
  );
  assert.equal(hijack.statusCode, 403);

  // Expired voice session rejected -> 401
  await prisma.voiceConversation.update({
    where: { id: convId },
    data: { expiresAt: new Date(Date.now() - 10_000) },
  });
  const expiredSess = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { conversationId: convId, toolName: 'getMyComplaints', args: {} },
    ananya.tokens.accessToken
  );
  assert.equal(expiredSess.statusCode, 401);
});

test('Phase 4.5 & 4.6: Database integrity, rate limiting, CORS, Helmet headers & validation hardening', async () => {
  // 1. Helmet headers + X-Request-Id
  const health = await requestJson('GET', '/api/v1/health');
  assert.equal(health.statusCode, 200);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(health.headers.get('x-request-id'));

  // 2. CORS blocks unauthorized origin -> 403
  const blockedCors = await requestJson('GET', '/api/v1/health', null, null, {
    Origin: 'https://unauthorized-evil-origin.example',
  });
  assert.equal(blockedCors.statusCode, 403);

  // 3. Rate limiting triggers 429 with Retry-After header when exceeded
  const rlKey = `p4-rl-${Date.now()}`;
  let saw429 = false;
  for (let i = 0; i < env.rateLimit.maxRequests + 5; i += 1) {
    const res = await requestJson('GET', '/api/v1/health', null, null, {
      'x-test-rate-limit': 'true',
      'x-test-rate-limit-key': rlKey,
    });
    if (res.statusCode === 429) {
      assert.ok(res.headers.get('retry-after'));
      saw429 = true;
      break;
    }
  }
  assert.equal(saw429, true);

  // 4. Malformed JSON & invalid IDs
  const badJson = await requestJson('POST', '/api/v1/auth/login', '{bad-json', null, {
    'Content-Type': 'application/json',
  });
  assert.equal(badJson.statusCode, 400);

  // 5. Counters stay synchronized (>= max(_id)) across collections in aquanex_staging
  for (const colName of ['users', 'localities', 'incidents', 'assignments', 'tanker_bookings', 'notifications']) {
    const agg = await prisma.$runCommandRaw({
      aggregate: colName,
      pipeline: [{ $group: { _id: null, maxId: { $max: '$_id' } } }],
      cursor: {},
    });
    const maxId = Number(agg?.cursor?.firstBatch?.[0]?.maxId || 0);
    const counter = await prisma.counter.findUnique({ where: { id: colName } });
    assert.ok(counter && counter.seq >= maxId, `Counter for ${colName} (${counter?.seq}) fell behind maxId (${maxId})`);
  }
});
