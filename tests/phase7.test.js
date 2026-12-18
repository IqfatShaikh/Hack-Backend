import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');

let server;
let baseUrl;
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
  if (createdSensorIds.length > 0) {
    const alerts = await prisma.sensorAlert.findMany({
      where: { deviceId: { in: createdSensorIds } },
      select: { id: true },
    });
    const alertIds = alerts.map((a) => a.id);
    if (alertIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          eventType: 'SENSOR_ALERT',
          relatedRecordId: { in: alertIds },
        },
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

test('Phase 7 (1-9): Sensor registration, updates, locality scoping & RBAC', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const citizen = await loginAs('citizen.ananya@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const suffix = Date.now();

  // 5-6. Invalid sensorType and invalid localityId rejected
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/sensors',
        {
          deviceName: 'Invalid Type Sensor',
          assetId: `AQX-BAD-${suffix}`,
          localityId: indiranagar.id,
          sensorType: 'INVALID_TYPE',
          latitude: 12.97,
          longitude: 77.64,
        },
        admin.tokens.accessToken
      )
    ).statusCode,
    400
  );

  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/sensors',
        {
          deviceName: 'Invalid Loc Sensor',
          assetId: `AQX-BADLOC-${suffix}`,
          localityId: 999999,
          sensorType: 'WATER_FLOW',
          latitude: 12.97,
          longitude: 77.64,
        },
        admin.tokens.accessToken
      )
    ).statusCode,
    404
  );

  // 1. Admin registers WATER_FLOW sensor (receives one-time raw deviceToken; hash never exposed)
  const regRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: 'Indiranagar Flow Node P7',
      assetId: `AQX-P7-FLOW-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_FLOW',
      latitude: 12.9781,
      longitude: 77.6409,
      defaultUnit: 'LPM',
    },
    admin.tokens.accessToken
  );
  assert.equal(regRes.statusCode, 201);
  const sensor = regRes.body.data.sensor;
  createdSensorIds.push(sensor.id);
  assert.equal(sensor.deviceTokenHash, undefined);
  assert.ok(regRes.body.data.deviceCredentials.deviceToken.startsWith('aqx_dev_'));

  // 2 & 3. Admin views & updates sensor
  const listRes = await requestJson('GET', '/api/v1/sensors', null, admin.tokens.accessToken);
  assert.equal(listRes.statusCode, 200);
  assert.ok(listRes.body.data.sensors.some((s) => s.id === sensor.id));

  const updateRes = await requestJson(
    'PATCH',
    `/api/v1/sensors/${sensor.id}`,
    { deviceName: 'Indiranagar Main Flow Node P7' },
    admin.tokens.accessToken
  );
  assert.equal(updateRes.statusCode, 200);
  assert.equal(updateRes.body.data.sensor.deviceName, 'Indiranagar Main Flow Node P7');

  // 4. Admin deactivates sensor -> status & isActive sync
  const deactivateRes = await requestJson(
    'PATCH',
    `/api/v1/sensors/${sensor.id}/status`,
    { deviceStatus: 'INACTIVE' },
    admin.tokens.accessToken
  );
  assert.equal(deactivateRes.statusCode, 200);
  assert.equal(deactivateRes.body.data.sensor.deviceStatus, 'INACTIVE');
  assert.equal(deactivateRes.body.data.sensor.isActive, false);

  // 7 & 8. Locality Head views own locality sensor, blocked from other locality's sensor
  const headOwnRes = await requestJson(
    'GET',
    `/api/v1/sensors/${sensor.id}`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(headOwnRes.statusCode, 200);

  const headOtherRes = await requestJson(
    'GET',
    `/api/v1/sensors/${sensor.id}`,
    null,
    koramangalaHead.tokens.accessToken
  );
  assert.equal(headOtherRes.statusCode, 403);

  // 9. Citizen cannot access sensor administration
  assert.equal(
    (await requestJson('GET', '/api/v1/sensors', null, citizen.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('POST', '/api/v1/sensors', {}, citizen.tokens.accessToken)).statusCode,
    403
  );
});

test('Phase 7 (10-17, 25-28): ESP32 device authentication, HMAC replay protection, token rotation & idempotency', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const suffix = Date.now();

  // Register two sensors: flow sensor & level sensor
  const s1Res = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: 'ESP32 Flow Sensor',
      assetId: `AQX-ESP-FLOW-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_FLOW',
      latitude: 12.978,
      longitude: 77.641,
      defaultUnit: 'LPM',
    },
    admin.tokens.accessToken
  );
  const sensor1 = s1Res.body.data.sensor;
  let token1 = s1Res.body.data.deviceCredentials.deviceToken;
  createdSensorIds.push(sensor1.id);

  const s2Res = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: 'ESP32 Tank Level Sensor',
      assetId: `AQX-ESP-LVL-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_LEVEL',
      latitude: 12.979,
      longitude: 77.642,
      defaultUnit: '%',
      tankHeightCm: 400,
      tankCapacityLiters: 20000,
    },
    admin.tokens.accessToken
  );
  const sensor2 = s2Res.body.data.sensor;
  const token2 = s2Res.body.data.deviceCredentials.deviceToken;
  createdSensorIds.push(sensor2.id);

  const validBody = {
    sensorId: sensor1.id,
    parameter: 'FLOW_RATE',
    value: 18.5,
    unit: 'LPM',
    recordedAt: new Date().toISOString(),
    source: 'ACTUAL',
    idempotencyKey: `idem-flow-${suffix}-1`,
  };

  // 26. Unauthenticated ACTUAL ingestion rejected
  assert.equal((await requestJson('POST', '/api/v1/iot/readings', validBody)).statusCode, 401);

  // 11. Invalid credentials rejected
  assert.equal(
    (
      await requestJson('POST', '/api/v1/iot/readings', validBody, null, {
        'x-device-id': sensor1.assetId,
        'x-device-token': 'wrong-token',
      })
    ).statusCode,
    401
  );

  // 14. Device 1 cannot submit reading for Sensor 2 -> 403
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        { ...validBody, sensorId: sensor2.id },
        null,
        { 'x-device-id': sensor1.assetId, 'x-device-token': token1 }
      )
    ).statusCode,
    403
  );

  // 16 & 17. Invalid HMAC signature and expired timestamp rejected
  assert.equal(
    (
      await requestJson('POST', '/api/v1/iot/readings', validBody, null, {
        'x-device-id': sensor1.assetId,
        'x-device-token': token1,
        'x-device-timestamp': String(Math.floor(Date.now() / 1000)),
        'x-device-nonce': 'bad-sig-nonce',
        'x-device-signature': '0'.repeat(64),
      })
    ).statusCode,
    401
  );

  const expiredHeaders = signDeviceHeaders(
    sensor1.assetId,
    token1,
    validBody,
    Math.floor(Date.now() / 1000) - 3600
  );
  assert.equal(
    (await requestJson('POST', '/api/v1/iot/readings', validBody, null, expiredHeaders)).statusCode,
    401
  );

  // 10 & 18. Valid HMAC-signed ACTUAL reading accepted
  const signedHeaders = signDeviceHeaders(sensor1.assetId, token1, validBody);
  const ingestRes = await requestJson('POST', '/api/v1/iot/readings', validBody, null, signedHeaders);
  assert.equal(ingestRes.statusCode, 201);
  assert.equal(ingestRes.body.data.reading.source, 'ACTUAL');

  // Replaying same nonce rejected
  assert.equal(
    (await requestJson('POST', '/api/v1/iot/readings', validBody, null, signedHeaders)).statusCode,
    401
  );

  // 25. Duplicate idempotencyKey with fresh signature returns 200 without duplicating reading
  const retryHeaders = signDeviceHeaders(sensor1.assetId, token1, validBody);
  const retryRes = await requestJson('POST', '/api/v1/iot/readings', validBody, null, retryHeaders);
  assert.equal(retryRes.statusCode, 200);
  assert.equal(retryRes.body.data.duplicate, true);
  assert.equal(
    await prisma.sensorReading.count({ where: { idempotencyKey: validBody.idempotencyKey } }),
    1
  );

  // 15. Token rotation immediately invalidates old token; new token works
  const rotRes = await requestJson(
    'POST',
    `/api/v1/sensors/${sensor1.id}/rotate-token`,
    {},
    admin.tokens.accessToken
  );
  assert.equal(rotRes.statusCode, 200);
  const rotatedToken = rotRes.body.data.deviceCredentials.deviceToken;
  assert.notEqual(rotatedToken, token1);

  const secondBody = {
    ...validBody,
    value: 20.1,
    idempotencyKey: `idem-flow-${suffix}-2`,
  };
  assert.equal(
    (
      await requestJson('POST', '/api/v1/iot/readings', secondBody, null, {
        'x-device-id': sensor1.assetId,
        'x-device-token': token1,
      })
    ).statusCode,
    401
  );
  assert.equal(
    (
      await requestJson('POST', '/api/v1/iot/readings', secondBody, null, {
        'x-device-id': sensor1.assetId,
        'x-device-token': rotatedToken,
      })
    ).statusCode,
    201
  );
  token1 = rotatedToken;

  // 12 & 13. Maintenance & Inactive devices rejected
  await requestJson(
    'PATCH',
    `/api/v1/sensors/${sensor1.id}/status`,
    { deviceStatus: 'MAINTENANCE' },
    admin.tokens.accessToken
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        { ...secondBody, idempotencyKey: `idem-maint-${suffix}` },
        null,
        { 'x-device-id': sensor1.assetId, 'x-device-token': token1 }
      )
    ).statusCode,
    403
  );

  await requestJson(
    'PATCH',
    `/api/v1/sensors/${sensor1.id}/status`,
    { deviceStatus: 'INACTIVE' },
    admin.tokens.accessToken
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        { ...secondBody, idempotencyKey: `idem-inact-${suffix}` },
        null,
        { 'x-device-id': sensor1.assetId, 'x-device-token': token1 }
      )
    ).statusCode,
    403
  );

  // 19 & 27-28. Water level reading (ACTUAL) + Admin SIMULATED reading remain distinct
  const levelRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    {
      sensorId: sensor2.id,
      parameter: 'WATER_LEVEL',
      value: 75,
      unit: '%',
      recordedAt: new Date().toISOString(),
      source: 'ACTUAL',
    },
    null,
    { 'x-device-id': sensor2.assetId, 'x-device-token': token2 }
  );
  assert.equal(levelRes.statusCode, 201);
  assert.equal(levelRes.body.data.reading.estimatedVolumeLiters, 15000);

  const simRes = await requestJson(
    'POST',
    '/api/v1/iot/readings/simulate',
    {
      sensorId: sensor2.id,
      parameter: 'WATER_LEVEL',
      value: 60,
      unit: '%',
      recordedAt: new Date().toISOString(),
      source: 'SIMULATED',
    },
    admin.tokens.accessToken
  );
  assert.equal(simRes.statusCode, 201);
  assert.equal(simRes.body.data.reading.source, 'SIMULATED');

  // Cannot submit SIMULATED via physical /iot/readings
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        {
          sensorId: sensor2.id,
          parameter: 'WATER_LEVEL',
          value: 50,
          unit: '%',
          recordedAt: new Date().toISOString(),
          source: 'SIMULATED',
        },
        null,
        { 'x-device-id': sensor2.assetId, 'x-device-token': token2 }
      )
    ).statusCode,
    400
  );
});

test('Phase 7 (20-24, 29-46): Parameter/unit validation, thresholds, alert lifecycle, concurrency, notifications & health', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const suffix = Date.now();

  const regRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: 'Water Quality Node P7',
      assetId: `AQX-QUAL-${suffix}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_QUALITY',
      latitude: 12.977,
      longitude: 77.64,
      defaultUnit: 'NTU',
    },
    admin.tokens.accessToken
  );
  assert.equal(regRes.statusCode, 201);
  const sensor = regRes.body.data.sensor;
  const devToken = regRes.body.data.deviceCredentials.deviceToken;
  createdSensorIds.push(sensor.id);
  const authHeaders = { 'x-device-id': sensor.assetId, 'x-device-token': devToken };

  // Configure turbidity thresholds: maxWarning = 5 NTU, maxCritical = 10 NTU
  const threshRes = await requestJson(
    'PUT',
    `/api/v1/sensors/${sensor.id}/thresholds`,
    {
      parameter: 'TURBIDITY',
      unit: 'NTU',
      minWarning: 0,
      maxWarning: 5,
      minCritical: 0,
      maxCritical: 10,
      isActive: true,
    },
    admin.tokens.accessToken
  );
  assert.equal(threshRes.statusCode, 200);

  // 21-24. Incompatible parameter, invalid unit, invalid timestamp, future timestamp rejected
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        { parameter: 'FLOW_RATE', value: 10, unit: 'LPM', recordedAt: new Date().toISOString() },
        null,
        authHeaders
      )
    ).statusCode,
    400
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        { parameter: 'TURBIDITY', value: 2, unit: 'BADUNIT', recordedAt: new Date().toISOString() },
        null,
        authHeaders
      )
    ).statusCode,
    400
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        { parameter: 'TURBIDITY', value: 2, unit: 'NTU', recordedAt: 'not-a-date' },
        null,
        authHeaders
      )
    ).statusCode,
    400
  );
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/iot/readings',
        {
          parameter: 'TURBIDITY',
          value: 2,
          unit: 'NTU',
          recordedAt: new Date(Date.now() + 3600_000).toISOString(),
        },
        null,
        authHeaders
      )
    ).statusCode,
    400
  );

  // 20 & 29. Normal reading does not create alert
  const normalRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { parameter: 'TURBIDITY', value: 2.1, unit: 'NTU', recordedAt: new Date().toISOString() },
    null,
    authHeaders
  );
  assert.equal(normalRes.statusCode, 201);
  assert.equal(normalRes.body.data.evaluation.status, 'NORMAL');

  // 43. lastSeenAt updated -> sensor is ONLINE
  const healthOnline = await requestJson(
    'GET',
    `/api/v1/sensors/${sensor.id}/health`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(healthOnline.statusCode, 200);
  assert.equal(healthOnline.body.data.health.healthState, 'ONLINE');

  // 30, 38-39. Warning reading creates WARNING alert + SENSOR_ALERT notification to Locality Head
  const warnRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { parameter: 'TURBIDITY', value: 6.8, unit: 'NTU', recordedAt: new Date().toISOString() },
    null,
    authHeaders
  );
  assert.equal(warnRes.statusCode, 201);
  assert.equal(warnRes.body.data.evaluation.status, 'ALERT_CREATED');
  const alertId = warnRes.body.data.evaluation.alert.id;
  assert.equal(warnRes.body.data.evaluation.alert.severity, 'WARNING');
  assert.equal(warnRes.body.data.evaluation.alert.occurrenceCount, 1);

  const headNotifCount1 = await prisma.notification.count({
    where: {
      recipientId: indiraHead.user.id,
      eventType: 'SENSOR_ALERT',
      relatedRecordId: alertId,
    },
  });
  assert.equal(headNotifCount1, 1);

  // 32 & 40. Repeated warning reading deduplicates alert & does NOT spam notifications
  const warn2Res = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { parameter: 'TURBIDITY', value: 7.2, unit: 'NTU', recordedAt: new Date().toISOString() },
    null,
    authHeaders
  );
  assert.equal(warn2Res.statusCode, 201);
  assert.equal(warn2Res.body.data.evaluation.status, 'DEDUPLICATED');
  assert.equal(warn2Res.body.data.evaluation.alert.occurrenceCount, 2);

  const headNotifCount2 = await prisma.notification.count({
    where: {
      recipientId: indiraHead.user.id,
      eventType: 'SENSOR_ALERT',
      relatedRecordId: alertId,
    },
  });
  assert.equal(headNotifCount2, 1);

  // 33. Locality Head acknowledges alert; other locality head blocked -> 403; repeated reading still does not create duplicate
  assert.equal(
    (
      await requestJson(
        'PATCH',
        `/api/v1/sensor-alerts/${alertId}/acknowledge`,
        {},
        koramangalaHead.tokens.accessToken
      )
    ).statusCode,
    403
  );

  const ackRes = await requestJson(
    'PATCH',
    `/api/v1/sensor-alerts/${alertId}/acknowledge`,
    {},
    indiraHead.tokens.accessToken
  );
  assert.equal(ackRes.statusCode, 200);
  assert.equal(ackRes.body.data.alert.status, 'ACKNOWLEDGED');

  const warnAfterAck = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { parameter: 'TURBIDITY', value: 7.9, unit: 'NTU', recordedAt: new Date().toISOString() },
    null,
    authHeaders
  );
  assert.equal(warnAfterAck.body.data.evaluation.alert.id, alertId);
  assert.equal(warnAfterAck.body.data.evaluation.alert.occurrenceCount, 3);

  // 31, 34, 41. Severity escalation WARNING -> CRITICAL triggers escalation notification
  const critRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { parameter: 'TURBIDITY', value: 12.4, unit: 'NTU', recordedAt: new Date().toISOString() },
    null,
    authHeaders
  );
  assert.equal(critRes.statusCode, 201);
  assert.equal(critRes.body.data.evaluation.status, 'ESCALATED');
  assert.equal(critRes.body.data.evaluation.alert.severity, 'CRITICAL');

  const headNotifCount3 = await prisma.notification.count({
    where: {
      recipientId: indiraHead.user.id,
      eventType: 'SENSOR_ALERT',
      relatedRecordId: alertId,
    },
  });
  assert.equal(headNotifCount3, 2);

  // 37. Concurrent critical readings do NOT create duplicate active alerts
  await Promise.all([
    requestJson(
      'POST',
      '/api/v1/iot/readings',
      { parameter: 'TURBIDITY', value: 13.1, unit: 'NTU', recordedAt: new Date().toISOString() },
      null,
      authHeaders
    ),
    requestJson(
      'POST',
      '/api/v1/iot/readings',
      { parameter: 'TURBIDITY', value: 13.4, unit: 'NTU', recordedAt: new Date().toISOString() },
      null,
      authHeaders
    ),
  ]);
  const activeAlertsCount = await prisma.sensorAlert.count({
    where: { deviceId: sensor.id, parameter: 'TURBIDITY', status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } },
  });
  assert.equal(activeAlertsCount, 1);

  // 35-36, 42. Normal reading resolves alert & sends recovery notification; historical alert preserved
  const recovRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    { parameter: 'TURBIDITY', value: 1.8, unit: 'NTU', recordedAt: new Date().toISOString() },
    null,
    authHeaders
  );
  assert.equal(recovRes.statusCode, 201);
  assert.equal(recovRes.body.data.evaluation.status, 'RECOVERED');
  assert.equal(recovRes.body.data.evaluation.alert.status, 'RESOLVED');

  const headNotifCount4 = await prisma.notification.count({
    where: {
      recipientId: indiraHead.user.id,
      eventType: 'SENSOR_ALERT',
      relatedRecordId: alertId,
    },
  });
  assert.equal(headNotifCount4, 3);

  // 44-46. Offline inference when lastSeenAt exceeds timeout, distinct from INACTIVE/MAINTENANCE
  await prisma.sensorDevice.update({
    where: { id: sensor.id },
    data: { lastSeenAt: new Date(Date.now() - 10 * 60 * 1000) },
  });
  const healthOffline = await requestJson(
    'GET',
    `/api/v1/sensors/${sensor.id}/health`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(healthOffline.body.data.health.healthState, 'OFFLINE');

  const summaryRes = await requestJson(
    'GET',
    '/api/v1/sensors/health/summary',
    null,
    admin.tokens.accessToken
  );
  assert.equal(summaryRes.statusCode, 200);
  assert.ok(summaryRes.body.data.summary.offline >= 1);

  // Reading history filterable by source
  const historyRes = await requestJson(
    'GET',
    `/api/v1/readings?sensorId=${sensor.id}&source=ACTUAL`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(historyRes.statusCode, 200);
  assert.ok(historyRes.body.data.readings.length >= 6);
});
