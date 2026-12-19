import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, checkDatabaseHealth, disconnectDatabase } = await import('../src/config/database.js');
const { normalizeDatabaseUrl } = await import('../src/config/env.js');

let server;
let baseUrl;
const createdUserIds = [];
const createdSensorIds = [];
const createdIncidentIds = [];
const createdBookingIds = [];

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
    if (createdIncidentIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          eventType: { in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED', 'ASSIGNMENT_CREATED', 'ASSIGNMENT_UPDATED'] },
          relatedRecordId: { in: createdIncidentIds },
        },
      });
      await prisma.statusHistory.deleteMany({
        where: { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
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

test('MongoDB Migration: Connectivity ping, multi-host URI normalization & case-insensitive searches', async () => {
  assert.equal(await checkDatabaseHealth(), true);

  // Multi-host seedlist URI & mongodb+srv URI validation
  const multiHost = normalizeDatabaseUrl(
    'mongodb://user1:p@ss#1@host1:27017,host2:27017,host3:27017/aquanex?ssl=true&replicaSet=atlas'
  );
  assert.equal(
    multiHost,
    'mongodb://user1:p%40ss%231@host1:27017,host2:27017,host3:27017/aquanex?ssl=true&replicaSet=atlas'
  );
  assert.equal(
    normalizeDatabaseUrl('mongodb+srv://user1:pass1@cluster0.mongodb.net/aquanex'),
    'mongodb+srv://user1:pass1@cluster0.mongodb.net/aquanex'
  );
  assert.throws(() => normalizeDatabaseUrl('mongodb+srv://user1:pass1@cluster0.mongodb.net:27017/aquanex'));

  // Case-insensitive search verification across core services
  const admin = await loginAs('admin@aquanex.io');
  const token = admin.tokens.accessToken;

  const [usersRes, locRes, incRes, tankRes, sensRes, bookRes] = await Promise.all([
    requestJson('GET', '/api/v1/users?search=AARAV', null, token),
    requestJson('GET', '/api/v1/localities?search=indiranagar', null, token),
    requestJson('GET', '/api/v1/incidents?search=JUNCTION', null, token),
    requestJson('GET', '/api/v1/tankers?search=tanker-01', null, token),
    requestJson('GET', '/api/v1/sensors?search=sens-ind-001', null, token),
    requestJson('GET', '/api/v1/bookings?search=ITPL', null, token),
  ]);

  assert.equal(usersRes.statusCode, 200);
  assert.ok(usersRes.body.data.users.some((u) => u.email === 'admin@aquanex.io'));
  assert.equal(locRes.statusCode, 200);
  assert.ok(locRes.body.data.localities.some((l) => l.name.includes('Indiranagar')));
  assert.equal(incRes.statusCode, 200);
  assert.ok(Array.isArray(incRes.body.data.incidents));
  assert.equal(tankRes.statusCode, 200);
  assert.ok(tankRes.body.data.tankers.some((t) => t.tankerName === 'AQX-TANKER-01'));
  assert.equal(sensRes.statusCode, 200);
  assert.ok(sensRes.body.data.sensors.some((s) => s.assetId === 'AQX-SENS-IND-001'));
  assert.equal(bookRes.statusCode, 200);
  assert.ok(Array.isArray(bookRes.body.data.bookings));
});

test('MongoDB Migration: Partial unique indexes (multiple NULL phones & duplicate rejection) + Float precision', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const token = admin.tokens.accessToken;
  const tag = Date.now();

  // Multiple users with phone = null succeed via partial unique index
  const r1 = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Mongo Null Phone One',
    email: `mongo.null1.${tag}@aquanex.io`,
    password: 'Password123',
  });
  const r2 = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Mongo Null Phone Two',
    email: `mongo.null2.${tag}@aquanex.io`,
    password: 'Password123',
  });
  assert.equal(r1.statusCode, 201);
  assert.equal(r2.statusCode, 201);
  createdUserIds.push(r1.body.data.user.id, r2.body.data.user.id);

  // Duplicate non-null phone rejected with 409 Conflict
  const phone = `+91888${String(tag).slice(-7)}`;
  const u3 = await requestJson(
    'POST',
    '/api/v1/users',
    {
      name: 'Mongo Phone Owner',
      email: `mongo.phone1.${tag}@aquanex.io`,
      password: 'Password123',
      role: 'CITIZEN',
      phone,
    },
    token
  );
  assert.equal(u3.statusCode, 201);
  createdUserIds.push(u3.body.data.user.id);

  const u4 = await requestJson(
    'POST',
    '/api/v1/users',
    {
      name: 'Mongo Phone Dup',
      email: `mongo.phone2.${tag}@aquanex.io`,
      password: 'Password123',
      role: 'CITIZEN',
      phone,
    },
    token
  );
  assert.equal(u4.statusCode, 409);

  // Float precision & integer ID check on incident + sensor + reading idempotency
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const incRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'MongoDB float coordinate verification report',
      latitude: 12.971234567,
      longitude: 77.641234567,
      address: '12th Main, Indiranagar',
      localityId: indiranagar.id,
    },
    r1.body.data.tokens.accessToken
  );
  assert.equal(incRes.statusCode, 201);
  const inc = incRes.body.data.incident;
  createdIncidentIds.push(inc.id);
  assert.equal(Number.isInteger(inc.id), true);
  assert.equal(typeof inc.latitude, 'number');
  assert.equal(inc.latitude, 12.9712346);

  // Multiple null idempotencyKey readings & duplicate key replay
  const sensRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: `Mongo Sensor ${tag}`,
      assetId: `AQX-MNG-${tag}`,
      localityId: indiranagar.id,
      sensorType: 'WATER_QUALITY',
      deviceStatus: 'ACTIVE',
      latitude: 12.9781,
      longitude: 77.6409,
    },
    token
  );
  assert.equal(sensRes.statusCode, 201);
  const { sensor, deviceCredentials } = sensRes.body.data;
  createdSensorIds.push(sensor.id);

  const sendDeviceReading = async (value, idempotencyKey = undefined) => {
    const bodyObj = {
      parameter: 'PH',
      value,
      unit: 'pH',
      recordedAt: new Date().toISOString(),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };
    const ts = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomUUID();
    const sig = crypto
      .createHmac('sha256', deviceCredentials.deviceToken)
      .update(`${ts}.${nonce}.${JSON.stringify(bodyObj)}`)
      .digest('hex');

    return requestJson('POST', '/api/v1/iot/readings', bodyObj, null, {
      'x-device-id': deviceCredentials.assetId,
      'x-device-token': deviceCredentials.deviceToken,
      'x-device-timestamp': ts,
      'x-device-nonce': nonce,
      'x-device-signature': sig,
    });
  };

  const nullRead1 = await sendDeviceReading(7.12345);
  const nullRead2 = await sendDeviceReading(7.23456);
  assert.equal(nullRead1.statusCode, 201);
  assert.equal(nullRead2.statusCode, 201);
  assert.equal(nullRead1.body.data.reading.value, 7.1235);

  const idk = `mongo-idk-${tag}`;
  const idem1 = await sendDeviceReading(7.35, idk);
  const idem2 = await sendDeviceReading(7.35, idk);
  assert.equal(idem1.statusCode, 201);
  assert.equal(idem2.statusCode, 200);
  assert.equal(idem2.body.data.duplicate, true);
});
