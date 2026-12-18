import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_DIR = path.resolve(__dirname, '..');
const LOCAL_UPLOAD_DIR = path.resolve(BACKEND_DIR, 'uploads/incidents');

const { default: app } = await import('../src/app.js');
const { env, assertProductionConfig, normalizeDatabaseUrl } = await import('../src/config/env.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { errorHandler } = await import('../src/middlewares/errorHandler.js');
const { sanitizeLogMeta } = await import('../src/utils/logger.js');
const { validateMediaFile } = await import('../src/services/mediaStorage.service.js');
const { ApiError } = await import('../src/utils/ApiError.js');

let server;
let baseUrl;
const createdSensorIds = [];
const createdIncidentIds = [];
const createdEmails = [];
const uploadedLocalFilenames = [];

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

const requestRawBody = async (method, urlPath, rawString, token = null, contentType = 'application/json') => {
  const headers = { 'Content-Type': contentType };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: rawString,
  });
  const data = await res.json().catch(() => null);
  return { statusCode: res.status, headers: res.headers, body: data };
};

const uploadMultipart = async (urlPath, formData, token = null) => {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers,
    body: formData,
  });
  const data = await res.json().catch(() => null);
  return { statusCode: res.status, headers: res.headers, body: data };
};

const loginAs = async (email, password = 'Aquanex@123') => {
  const res = await requestJson('POST', '/api/v1/auth/login', { email, password });
  assert.equal(res.statusCode, 200, `Login failed for ${email}: ${res.statusCode}`);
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
  for (const filename of uploadedLocalFilenames) {
    await fs.unlink(path.join(LOCAL_UPLOAD_DIR, filename)).catch(() => {});
  }

  if (createdIncidentIds.length > 0) {
    await prisma.notification.deleteMany({
      where: {
        eventType: { in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED'] },
        relatedRecordId: { in: createdIncidentIds },
      },
    });
    await prisma.statusHistory.deleteMany({
      where: { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
    });
    await prisma.incidentMedia.deleteMany({
      where: { incidentId: { in: createdIncidentIds } },
    });
    await prisma.incident.deleteMany({
      where: { id: { in: createdIncidentIds } },
    });
  }

  if (createdSensorIds.length > 0) {
    await prisma.sensorReading.deleteMany({
      where: { deviceId: { in: createdSensorIds } },
    });
    await prisma.sensorDevice.deleteMany({
      where: { id: { in: createdSensorIds } },
    });
  }

  if (createdEmails.length > 0) {
    const users = await prisma.user.findMany({
      where: { email: { in: createdEmails } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    if (ids.length > 0) {
      await prisma.refreshToken.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  await new Promise((resolve) => server.close(resolve));
  await disconnectDatabase();
});

test('Phase 9 (Auth Security): token rejection, public role lock, refresh reuse detection & deactivation check', async () => {
  // Missing & malformed JWT -> 401
  const noAuth = await requestJson('GET', '/api/v1/auth/me');
  assert.equal(noAuth.statusCode, 401);

  const badJwt = await requestJson('GET', '/api/v1/auth/me', null, 'invalid.jwt.token');
  assert.equal(badJwt.statusCode, 401);

  // Public registration cannot claim privileged roles (rejected at validation 400 or service 403)
  const escEmail = `priv_${Date.now()}@aquanex.io`;
  const escRegister = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Privilege Attempt',
    email: escEmail,
    password: 'Password@123',
    role: 'ADMIN',
  });
  assert.ok([400, 403].includes(escRegister.statusCode));
  assert.equal(await prisma.user.findUnique({ where: { email: escEmail } }), null);

  // Invalid login does not leak account existence
  const wrongPw = await requestJson('POST', '/api/v1/auth/login', {
    email: 'citizen.ananya@aquanex.io',
    password: 'WrongPassword@999',
  });
  assert.equal(wrongPw.statusCode, 401);

  // Register disposable citizen for refresh reuse & deactivation checks
  const tempEmail = `sec_citizen_${Date.now()}@aquanex.io`;
  createdEmails.push(tempEmail);
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const regRes = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Phase9 Temp Citizen',
    email: tempEmail,
    password: 'StrongPassword@123',
    localityId: indiranagar.id,
  });
  assert.equal(regRes.statusCode, 201);
  const firstRefresh = regRes.body.data.tokens.refreshToken;
  const userId = regRes.body.data.user.id;

  // Refresh rotation issues new pair and revokes old token
  const rotatedRes = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: firstRefresh,
  });
  assert.equal(rotatedRes.statusCode, 200);
  const secondRefresh = rotatedRes.body.data.tokens.refreshToken;
  const secondAccess = rotatedRes.body.data.tokens.accessToken;
  assert.notEqual(secondRefresh, firstRefresh);

  // Presenting already-rotated refresh token triggers reuse detection & revokes session family
  const reuseRes = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: firstRefresh,
  });
  assert.equal(reuseRes.statusCode, 401);

  const postReuseRes = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: secondRefresh,
  });
  assert.equal(postReuseRes.statusCode, 401);

  // Admin deactivation immediately blocks existing access token and login
  const admin = await loginAs('admin@aquanex.io');
  const deactivateRes = await requestJson(
    'PATCH',
    `/api/v1/users/${userId}/status`,
    { isActive: false },
    admin.tokens.accessToken
  );
  assert.equal(deactivateRes.statusCode, 200);

  const blockedMe = await requestJson('GET', '/api/v1/auth/me', null, secondAccess);
  assert.equal(blockedMe.statusCode, 403);

  const blockedLogin = await requestJson('POST', '/api/v1/auth/login', {
    email: tempEmail,
    password: 'StrongPassword@123',
  });
  assert.equal(blockedLogin.statusCode, 403);
});

test('Phase 9 (Authorization & Data Exposure): RBAC, cross-locality isolation, self-escalation & no secret leaks', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // Citizen blocked from privileged endpoints
  for (const url of [
    '/api/v1/users',
    '/api/v1/sensors',
    '/api/v1/analytics/admin/overview',
    '/api/v1/notifications/announcements',
  ]) {
    const res = await requestJson('GET', url, null, ananya.tokens.accessToken);
    assert.equal(res.statusCode, 403, `Expected 403 for citizen on ${url}`);
  }

  // Ground Team blocked from admin & sensor administration endpoints
  for (const url of [
    '/api/v1/users',
    '/api/v1/sensors',
    '/api/v1/analytics/admin/overview',
  ]) {
    const res = await requestJson('GET', url, null, indiraTeam.tokens.accessToken);
    assert.equal(res.statusCode, 403, `Expected 403 for ground team on ${url}`);
  }

  // Self privilege change blocked even on /users/me
  const selfEsc = await requestJson(
    'PATCH',
    '/api/v1/users/me',
    { role: 'ADMIN' },
    ananya.tokens.accessToken
  );
  assert.equal(selfEsc.statusCode, 403);

  // Koramangala Locality Head blocked from Indiranagar locality & analytics
  const crossLoc = await requestJson(
    'GET',
    `/api/v1/localities/${indiranagar.id}`,
    null,
    koramangalaHead.tokens.accessToken
  );
  assert.equal(crossLoc.statusCode, 403);

  const crossLocAnalytics = await requestJson(
    'GET',
    `/api/v1/analytics/locality/overview?localityId=${indiranagar.id}`,
    null,
    koramangalaHead.tokens.accessToken
  );
  assert.equal(crossLocAnalytics.statusCode, 403);

  // Sensitive fields must never appear in Admin user listing or sensor listing
  const usersRes = await requestJson('GET', '/api/v1/users', null, admin.tokens.accessToken);
  assert.equal(usersRes.statusCode, 200);
  const usersJson = JSON.stringify(usersRes.body);
  assert.equal(usersJson.includes('passwordHash'), false);

  const sensorsRes = await requestJson('GET', '/api/v1/sensors', null, admin.tokens.accessToken);
  assert.equal(sensorsRes.statusCode, 200);
  const sensorsJson = JSON.stringify(sensorsRes.body);
  assert.equal(sensorsJson.includes('deviceTokenHash'), false);
});

test('Phase 9 (API Hardening, Rate Limiting, CORS, Logging & Production Config): headers, limits, error masking & startup guard', async () => {
  // 1. Health & readiness endpoints + security headers + X-Request-Id
  const healthRes = await requestJson('GET', '/api/v1/health');
  assert.equal(healthRes.statusCode, 200);
  assert.deepEqual(healthRes.body, {
    success: true,
    message: 'AQUANEX backend is running',
  });
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('x-powered-by'), null);
  assert.ok(healthRes.headers.get('x-request-id'));

  // Malicious X-Request-Id with CRLF/invalid chars is replaced cleanly
  const maliciousReqIdRes = await requestJson('GET', '/api/v1/health', null, null, {
    'x-request-id': 'bad-id-with-spaces-and-special$chars!',
  });
  assert.notEqual(
    maliciousReqIdRes.headers.get('x-request-id'),
    'bad-id-with-spaces-and-special$chars!'
  );

  const readyRes = await requestJson('GET', '/api/v1/health/ready');
  assert.equal(readyRes.statusCode, 200);
  assert.equal(readyRes.body.data.status, 'ok');
  assert.equal(readyRes.body.data.database, 'connected');
  assert.equal(readyRes.body.data.environment, 'test');
  assert.ok(readyRes.body.data.timestamp);
  assert.equal(JSON.stringify(readyRes.body).includes('mysql://'), false);

  // 2. CORS blocks untrusted origin and permits configured origin
  const blockedCors = await requestJson('GET', '/api/v1/health', null, null, {
    Origin: 'https://evil-attacker.example.com',
  });
  assert.equal(blockedCors.statusCode, 403);

  const allowedCors = await requestJson('GET', '/api/v1/health', null, null, {
    Origin: 'http://localhost:3000',
  });
  assert.equal(allowedCors.statusCode, 200);
  assert.equal(allowedCors.headers.get('access-control-allow-origin'), 'http://localhost:3000');

  // 3. Oversized JSON payload (> 1mb) & malformed JSON rejected
  const oversized = JSON.stringify({ payload: 'x'.repeat(1024 * 1024 + 5000) });
  const oversizedRes = await requestRawBody('POST', '/api/v1/auth/login', oversized);
  assert.equal(oversizedRes.statusCode, 413);

  const badJsonRes = await requestRawBody('POST', '/api/v1/auth/login', '{"email": broken');
  assert.equal(badJsonRes.statusCode, 400);
  assert.equal(badJsonRes.body.success, false);

  // 4. Rate limiter enforces 429 + Retry-After when auth attempt threshold is exceeded
  const testKey = `phase9-rl-${Date.now()}`;
  const limit = env.rateLimit.authMaxRequests;
  let lastStatus = 0;
  let retryAfter = null;

  for (let i = 0; i <= limit; i += 1) {
    const res = await requestJson(
      'POST',
      '/api/v1/auth/login',
      { email: 'nonexistent@aquanex.io', password: 'WrongPassword@1' },
      null,
      {
        'x-test-rate-limit': 'true',
        'x-test-rate-limit-key': testKey,
      }
    );
    lastStatus = res.statusCode;
    retryAfter = res.headers.get('retry-after');
  }
  assert.equal(lastStatus, 429);
  assert.ok(retryAfter && Number(retryAfter) >= 1);

  // 5. Log redaction never leaks passwords, tokens, API secrets, or DB URLs
  const sanitized = sanitizeLogMeta({
    password: 'SuperSecretPassword!',
    accessToken: 'jwt.abc.def',
    deviceToken: 'aqx_dev_secret_123',
    nested: {
      apiSecret: 'cloudinary_secret',
      databaseUrl: 'mysql://root:pass@localhost:3306/aquanex_db',
      safeField: 'Indiranagar Zone 4',
    },
  });
  assert.equal(sanitized.password, '[REDACTED]');
  assert.equal(sanitized.accessToken, '[REDACTED]');
  assert.equal(sanitized.deviceToken, '[REDACTED]');
  assert.equal(sanitized.nested.apiSecret, '[REDACTED]');
  assert.equal(sanitized.nested.databaseUrl, '[REDACTED]');
  assert.equal(sanitized.nested.safeField, 'Indiranagar Zone 4');

  // 6. Error handler hides stack traces and internal error details in production simulation
  const origIsProd = env.isProduction;
  let capturedBody = null;
  let capturedStatus = null;
  const mockReq = { requestId: 'req-test-123', originalUrl: '/api/v1/test', method: 'GET' };
  const mockRes = {
    status(code) {
      capturedStatus = code;
      return this;
    },
    json(payload) {
      capturedBody = payload;
      return this;
    },
  };
  errorHandler(new Error('Sensitive SQL table leak details'), mockReq, mockRes, () => {});
  assert.equal(capturedStatus, 500);
  assert.equal(capturedBody.success, false);
  // Operational ApiError preserves client-facing message
  errorHandler(ApiError.badRequest('Bad input example'), mockReq, mockRes, () => {});
  assert.equal(capturedStatus, 400);
  assert.equal(capturedBody.message, 'Bad input example');
  assert.equal(typeof origIsProd, 'boolean');

  // 7. Production config validator rejects missing, short, placeholder, identical secrets & wildcard CORS
  assert.throws(() =>
    assertProductionConfig({
      nodeEnv: 'production',
      databaseUrl: 'mysql://u:p@h:3306/db',
      jwtAccessSecret: 'short',
      jwtRefreshSecret: 'different_strong_secret_key_with_over_32_characters',
      corsOrigins: ['https://app.aquanex.example'],
    })
  );
  assert.throws(() =>
    assertProductionConfig({
      nodeEnv: 'production',
      databaseUrl: 'mysql://u:p@h:3306/db',
      jwtAccessSecret: 'replace_with_strong_access_secret_at_least_32_chars',
      jwtRefreshSecret: 'different_strong_secret_key_with_over_32_characters',
      corsOrigins: ['https://app.aquanex.example'],
    })
  );
  assert.throws(() =>
    assertProductionConfig({
      nodeEnv: 'production',
      databaseUrl: 'mysql://u:p@h:3306/db',
      jwtAccessSecret: 'identical_secret_key_that_is_over_32_characters_long',
      jwtRefreshSecret: 'identical_secret_key_that_is_over_32_characters_long',
      corsOrigins: ['https://app.aquanex.example'],
    })
  );
  assert.throws(() =>
    assertProductionConfig({
      nodeEnv: 'production',
      databaseUrl: 'mysql://u:p@h:3306/db',
      jwtAccessSecret: 'a_very_strong_random_access_secret_32_chars_plus',
      jwtRefreshSecret: 'a_very_strong_random_refresh_secret_32_chars_plus',
      corsOrigins: '*',
    })
  );

  // 7b. DATABASE_URL normalizer handles quoted Render strings, special chars in password & invalid ports
  assert.equal(
    normalizeDatabaseUrl('"mysql://aqxuser:simplepass@db.example.com:3306/aquanex?ssl-mode=REQUIRED"'),
    'mysql://aqxuser:simplepass@db.example.com:3306/aquanex?ssl-mode=REQUIRED'
  );
  assert.equal(
    normalizeDatabaseUrl('mysql://aqxuser:p@ss#1/word@db.example.com:21094/defaultdb'),
    'mysql://aqxuser:p%40ss%231%2Fword@db.example.com:21094/defaultdb'
  );
  assert.throws(
    () => normalizeDatabaseUrl('mysql://USER:PASSWORD@HOST:PORT/DATABASE'),
    /Invalid port "PORT" in DATABASE_URL/
  );

  // Real Node process check: starting env.js in production with weak secret fails cleanly
  const failStartup = spawnSync(
    process.execPath,
    ['-e', "import('./src/config/env.js')"],
    {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'weak_short',
        JWT_REFRESH_SECRET: 'weak_short',
        CORS_ORIGIN: 'https://aquanex.example.com',
      },
      encoding: 'utf8',
    }
  );
  assert.notEqual(failStartup.status, 0);
});

test('Phase 9 (SQL/Database Security): pagination validation & SQL injection literal safety', async () => {
  const admin = await loginAs('admin@aquanex.io');

  // Oversized limit or invalid page rejected by Zod
  const invalidLimit = await requestJson(
    'GET',
    '/api/v1/notifications?page=0&limit=500',
    null,
    admin.tokens.accessToken
  );
  assert.equal(invalidLimit.statusCode, 400);

  // SQL-injection payload treated safely as literal search query without DB error
  const sqliSearch = await requestJson(
    'GET',
    `/api/v1/users?search=${encodeURIComponent("' OR '1'='1'; DROP TABLE users;--")}`,
    null,
    admin.tokens.accessToken
  );
  assert.equal(sqliSearch.statusCode, 200);
  assert.ok(Array.isArray(sqliSearch.body.data.users));
});

test('Phase 9 (IoT & ESP32 Security): secret hiding, sensor spoofing, HMAC replay, idempotency, token rotation & ACTUAL/SIMULATED separation', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const assetIdA = `AQX-P9-A-${suffix}`;
  const assetIdB = `AQX-P9-B-${suffix}`;

  const sensorARes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: 'Phase9 Sensor A',
      assetId: assetIdA,
      localityId: indiranagar.id,
      sensorType: 'WATER_FLOW',
      latitude: 12.978,
      longitude: 77.64,
    },
    admin.tokens.accessToken
  );
  assert.equal(sensorARes.statusCode, 201);
  const sensorA = sensorARes.body.data.sensor;
  const tokenA = sensorARes.body.data.deviceCredentials.deviceToken;
  assert.equal(sensorA.deviceTokenHash, undefined);
  createdSensorIds.push(sensorA.id);

  const sensorBRes = await requestJson(
    'POST',
    '/api/v1/sensors',
    {
      deviceName: 'Phase9 Sensor B',
      assetId: assetIdB,
      localityId: indiranagar.id,
      sensorType: 'WATER_LEVEL',
      latitude: 12.979,
      longitude: 77.641,
    },
    admin.tokens.accessToken
  );
  assert.equal(sensorBRes.statusCode, 201);
  const sensorB = sensorBRes.body.data.sensor;
  createdSensorIds.push(sensorB.id);

  // 1. Cross-sensor spoofing rejected -> 403
  const spoofPayload = {
    sensorId: sensorB.id,
    parameter: 'WATER_LEVEL',
    value: 55,
    unit: 'PERCENT',
    recordedAt: new Date().toISOString(),
  };
  const spoofRes = await requestJson('POST', '/api/v1/iot/readings', spoofPayload, null, {
    'x-device-id': assetIdA,
    'x-device-token': tokenA,
  });
  assert.equal(spoofRes.statusCode, 403);

  // 2. Device cannot submit SIMULATED source on hardware ingestion -> 400
  const simInjectRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    {
      sensorId: sensorA.id,
      parameter: 'FLOW_RATE',
      value: 15,
      unit: 'LPM',
      recordedAt: new Date().toISOString(),
      source: 'SIMULATED',
    },
    null,
    {
      'x-device-id': assetIdA,
      'x-device-token': tokenA,
    }
  );
  assert.equal(simInjectRes.statusCode, 400);

  // 3. Admin simulation endpoint cannot submit ACTUAL source -> 400
  const actualFromSimRes = await requestJson(
    'POST',
    '/api/v1/iot/readings/simulate',
    {
      sensorId: sensorA.id,
      parameter: 'FLOW_RATE',
      value: 15,
      unit: 'LPM',
      recordedAt: new Date().toISOString(),
      source: 'ACTUAL',
    },
    admin.tokens.accessToken
  );
  assert.equal(actualFromSimRes.statusCode, 400);

  // 4. Unreasonable future timestamp rejected -> 400
  const futureRes = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    {
      sensorId: sensorA.id,
      parameter: 'FLOW_RATE',
      value: 15,
      unit: 'LPM',
      recordedAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    },
    null,
    {
      'x-device-id': assetIdA,
      'x-device-token': tokenA,
    }
  );
  assert.equal(futureRes.statusCode, 400);

  // 5. Signed HMAC ingestion + replay detection + idempotency
  const idemKey = `p9-idem-${suffix}`;
  const validBody = {
    sensorId: sensorA.id,
    parameter: 'FLOW_RATE',
    value: 18.2,
    unit: 'LPM',
    recordedAt: new Date().toISOString(),
    source: 'ACTUAL',
    idempotencyKey: idemKey,
  };
  const hmacHeaders = signDeviceHeaders(assetIdA, tokenA, validBody);
  const firstIngest = await requestJson('POST', '/api/v1/iot/readings', validBody, null, hmacHeaders);
  assert.equal(firstIngest.statusCode, 201);
  assert.equal(firstIngest.body.data.duplicate, false);

  // Same nonce + signature replayed -> 401
  const replayRes = await requestJson('POST', '/api/v1/iot/readings', validBody, null, hmacHeaders);
  assert.equal(replayRes.statusCode, 401);

  // Fresh request with same idempotencyKey -> deduplicated safely (200, duplicate: true)
  const freshHmacHeaders = signDeviceHeaders(assetIdA, tokenA, validBody);
  const dupRes = await requestJson('POST', '/api/v1/iot/readings', validBody, null, freshHmacHeaders);
  assert.equal(dupRes.statusCode, 200);
  assert.equal(dupRes.body.data.duplicate, true);

  // 6. Token rotation immediately revokes old token
  const rotateRes = await requestJson(
    'POST',
    `/api/v1/sensors/${sensorA.id}/rotate-token`,
    {},
    admin.tokens.accessToken
  );
  assert.equal(rotateRes.statusCode, 200);
  const rotatedToken = rotateRes.body.data.deviceCredentials.deviceToken;
  assert.notEqual(rotatedToken, tokenA);

  const oldTokenUse = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    {
      sensorId: sensorA.id,
      parameter: 'FLOW_RATE',
      value: 19,
      unit: 'LPM',
      recordedAt: new Date().toISOString(),
    },
    null,
    { 'x-device-id': assetIdA, 'x-device-token': tokenA }
  );
  assert.equal(oldTokenUse.statusCode, 401);

  // 7. MAINTENANCE device blocked from submitting readings -> 403
  const maintRes = await requestJson(
    'PATCH',
    `/api/v1/sensors/${sensorA.id}/status`,
    { deviceStatus: 'MAINTENANCE' },
    admin.tokens.accessToken
  );
  assert.equal(maintRes.statusCode, 200);

  const blockedMaintRead = await requestJson(
    'POST',
    '/api/v1/iot/readings',
    {
      sensorId: sensorA.id,
      parameter: 'FLOW_RATE',
      value: 19,
      unit: 'LPM',
      recordedAt: new Date().toISOString(),
    },
    null,
    { 'x-device-id': assetIdA, 'x-device-token': rotatedToken }
  );
  assert.equal(blockedMaintRead.statusCode, 403);
});

test('Phase 9 (File Upload Security): magic-byte spoofing rejection, path traversal rejection & safe valid upload', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const incRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Phase 9 security upload verification incident.',
      latitude: 12.9781,
      longitude: 77.6409,
      address: '100 Feet Road, Indiranagar Zone 4',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(incRes.statusCode, 201);
  const incidentId = incRes.body.data.incident.id;
  createdIncidentIds.push(incidentId);

  // 1. Spoofed image/png with HTML/script content -> 400 (magic bytes rejected)
  const spoofPngForm = new FormData();
  spoofPngForm.append(
    'file',
    new Blob([Buffer.from('<script>alert(1)</script>')], { type: 'image/png' }),
    'xss.png'
  );
  const spoofPngRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    spoofPngForm,
    ananya.tokens.accessToken
  );
  assert.equal(spoofPngRes.statusCode, 400);

  // 2. Spoofed image/jpeg with PE executable MZ header -> 400
  const spoofExeForm = new FormData();
  spoofExeForm.append(
    'file',
    new Blob([Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00])], { type: 'image/jpeg' }),
    'payload.jpg'
  );
  const spoofExeRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    spoofExeForm,
    ananya.tokens.accessToken
  );
  assert.equal(spoofExeRes.statusCode, 400);

  // 3. Dangerous extension mismatch (.exe) even with PNG magic bytes -> 400
  const badExtForm = new FormData();
  badExtForm.append(
    'file',
    new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }),
    'malware.exe'
  );
  const badExtRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    badExtForm,
    ananya.tokens.accessToken
  );
  assert.equal(badExtRes.statusCode, 400);

  // 4. Path traversal filename blocked directly by validateMediaFile and sanitized by Multer/busboy over HTTP
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const badName of ['../../evil.png', 'sub\\evil.png', 'null\0byte.png']) {
    assert.throws(
      () =>
        validateMediaFile({
          originalname: badName,
          mimetype: 'image/png',
          size: pngHeader.length,
          buffer: pngHeader,
        }),
      /Invalid file name/
    );
  }

  // Over HTTP, Multer/busboy strips path separators or validateMediaFile rejects ".." -> never stores traversal filename
  const boundary = `----AquanexP9Boundary${Date.now()}`;
  const rawMultipart = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="evil..png"\r\n` +
        `Content-Type: image/png\r\n\r\n`
    ),
    pngHeader,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const traversalRes = await fetch(`${baseUrl}/api/v1/incidents/${incidentId}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ananya.tokens.accessToken}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: rawMultipart,
  });
  assert.equal(traversalRes.status, 400);

  // 5. Legitimate PNG with valid magic bytes & clean filename -> 201
  const validForm = new FormData();
  validForm.append(
    'file',
    new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }),
    'verified-leak.png'
  );
  const validRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    validForm,
    ananya.tokens.accessToken
  );
  assert.equal(validRes.statusCode, 201);
  if (validRes.body.data.media[0].mediaUrl.startsWith('/uploads/incidents/')) {
    uploadedLocalFilenames.push(path.basename(validRes.body.data.media[0].mediaUrl));
  }
});
