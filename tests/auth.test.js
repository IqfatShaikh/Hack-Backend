import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');

let server;
let baseUrl;
const createdEmails = [];

const requestJson = (method, path, body = null, token = null) =>
  new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = {};
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const req = http.request(`${baseUrl}${path}`, { method, headers }, (res) => {
      let raw = '';
      res.on('data', (chunk) => {
        raw += chunk;
      });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          body: raw ? JSON.parse(raw) : null,
        });
      });
    });

    req.on('error', reject);
    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });

const loginAs = async (email, password = 'Aquanex@123') => {
  const res = await requestJson('POST', '/api/v1/auth/login', { email, password });
  assert.equal(res.statusCode, 200, `Expected 200 login for ${email}, got ${res.statusCode}`);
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
  if (createdEmails.length > 0) {
    const usersToDelete = await prisma.user.findMany({
      where: { email: { in: createdEmails } },
      select: { id: true },
    });
    const ids = usersToDelete.map((u) => u.id);
    if (ids.length > 0) {
      await prisma.refreshToken.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

test('1. Public registration creates CITIZEN only and rejects privileged role selection', async () => {
  const uniqueSuffix = Date.now();
  const citizenEmail = `citizen.test.${uniqueSuffix}@aquanex.io`;
  createdEmails.push(citizenEmail);

  // Attempt to register with ADMIN role -> rejected
  const privilegedAttempt = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Malicious User',
    email: `evil.${uniqueSuffix}@aquanex.io`,
    password: 'Password@123',
    role: 'ADMIN',
  });
  assert.equal(privilegedAttempt.statusCode, 400);
  assert.equal(privilegedAttempt.body.success, false);

  // Valid public registration -> defaults to CITIZEN
  const validRes = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Test Citizen',
    email: citizenEmail,
    password: 'Password@123',
    phone: `+9198${String(uniqueSuffix).slice(-8)}`,
  });

  assert.equal(validRes.statusCode, 201);
  assert.equal(validRes.body.success, true);
  assert.equal(validRes.body.data.user.role, 'CITIZEN');
  assert.equal(validRes.body.data.user.passwordHash, undefined);
  assert.ok(validRes.body.data.tokens.accessToken);
  assert.ok(validRes.body.data.tokens.refreshToken);
});

test('2. All four roles can log in and fetch /auth/me; invalid credentials fail', async () => {
  const badLogin = await requestJson('POST', '/api/v1/auth/login', {
    email: 'admin@aquanex.io',
    password: 'WrongPassword1',
  });
  assert.equal(badLogin.statusCode, 401);

  const accounts = [
    { email: 'admin@aquanex.io', expectedRole: 'ADMIN' },
    { email: 'head.indiranagar@aquanex.io', expectedRole: 'LOCALITY_HEAD' },
    { email: 'team.indiranagar@aquanex.io', expectedRole: 'GROUND_TEAM' },
    { email: 'citizen.ananya@aquanex.io', expectedRole: 'CITIZEN' },
  ];

  for (const account of accounts) {
    const auth = await loginAs(account.email);
    assert.equal(auth.user.role, account.expectedRole);

    const meRes = await requestJson('GET', '/api/v1/auth/me', null, auth.tokens.accessToken);
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.body.data.user.email, account.email);
    assert.equal(meRes.body.data.user.role, account.expectedRole);
    assert.equal(meRes.body.data.user.passwordHash, undefined);
  }
});

test('3. Unauthorized users cannot access protected APIs', async () => {
  const endpoints = [
    ['GET', '/api/v1/auth/me'],
    ['PATCH', '/api/v1/auth/change-password'],
    ['POST', '/api/v1/auth/logout'],
    ['GET', '/api/v1/users'],
    ['POST', '/api/v1/users'],
  ];

  for (const [method, path] of endpoints) {
    const noTokenRes = await requestJson(method, path);
    assert.equal(noTokenRes.statusCode, 401, `${method} ${path} should reject missing token`);

    const badTokenRes = await requestJson(method, path, null, 'invalid.jwt.token');
    assert.equal(badTokenRes.statusCode, 401, `${method} ${path} should reject invalid token`);
  }
});

test('4. Citizens cannot access Admin APIs or escalate roles', async () => {
  const citizenAuth = await loginAs('citizen.ananya@aquanex.io');
  const token = citizenAuth.tokens.accessToken;

  const listUsersRes = await requestJson('GET', '/api/v1/users', null, token);
  assert.equal(listUsersRes.statusCode, 403);

  const createUserRes = await requestJson(
    'POST',
    '/api/v1/users',
    {
      name: 'Unauthorized Admin',
      email: 'unauth.admin@aquanex.io',
      password: 'Password@123',
      role: 'ADMIN',
    },
    token
  );
  assert.equal(createUserRes.statusCode, 403);

  const roleEscalationRes = await requestJson(
    'PATCH',
    `/api/v1/users/${citizenAuth.user.id}/role`,
    { role: 'ADMIN' },
    token
  );
  assert.equal(roleEscalationRes.statusCode, 403);

  const statusChangeRes = await requestJson(
    'PATCH',
    `/api/v1/users/${citizenAuth.user.id}/status`,
    { isActive: false },
    token
  );
  assert.equal(statusChangeRes.statusCode, 403);
});

test('5. Locality Heads cannot access other localities', async () => {
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const admin = await loginAs('admin@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });

  // Own locality -> allowed
  const ownLocalityRes = await requestJson(
    'GET',
    `/api/v1/users/localities/${indiranagar.id}/members`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(ownLocalityRes.statusCode, 200);

  // Other locality -> forbidden
  const otherLocalityRes = await requestJson(
    'GET',
    `/api/v1/users/localities/${koramangala.id}/members`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(otherLocalityRes.statusCode, 403);

  // Querying another locality via /users?localityId=... -> forbidden
  const filteredUsersRes = await requestJson(
    'GET',
    `/api/v1/users?localityId=${koramangala.id}`,
    null,
    indiraHead.tokens.accessToken
  );
  assert.equal(filteredUsersRes.statusCode, 403);

  // Admin can access any locality -> allowed
  const adminLocalityRes = await requestJson(
    'GET',
    `/api/v1/users/localities/${koramangala.id}/members`,
    null,
    admin.tokens.accessToken
  );
  assert.equal(adminLocalityRes.statusCode, 200);
});

test('6. Ground Team members cannot access unrelated tasks', async () => {
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');

  const ownAssignment = await prisma.assignment.findFirst({
    where: { groundTeamId: indiraTeam.user.id },
  });
  const otherAssignment = await prisma.assignment.findFirst({
    where: { groundTeamId: koramangalaTeam.user.id },
  });

  assert.ok(ownAssignment, 'Expected seeded assignment for Indiranagar ground team');
  assert.ok(otherAssignment, 'Expected seeded assignment for Koramangala ground team');

  const ownTaskRes = await requestJson(
    'GET',
    `/api/v1/users/tasks/${ownAssignment.id}`,
    null,
    indiraTeam.tokens.accessToken
  );
  assert.equal(ownTaskRes.statusCode, 200);
  assert.equal(ownTaskRes.body.data.task.id, ownAssignment.id);

  const unrelatedTaskRes = await requestJson(
    'GET',
    `/api/v1/users/tasks/${otherAssignment.id}`,
    null,
    indiraTeam.tokens.accessToken
  );
  assert.equal(unrelatedTaskRes.statusCode, 403);

  const myTasksRes = await requestJson(
    'GET',
    '/api/v1/users/me/tasks',
    null,
    indiraTeam.tokens.accessToken
  );
  assert.equal(myTasksRes.statusCode, 200);
  assert.ok(
    myTasksRes.body.data.tasks.every((task) => task.groundTeamId === indiraTeam.user.id)
  );
});

test('7. Admin account creation, role update, activation/deactivation, refresh, logout, and password change', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const uniqueSuffix = Date.now();
  const teamEmail = `team.temp.${uniqueSuffix}@aquanex.io`;
  createdEmails.push(teamEmail);

  // Admin creates a Ground Team user
  const createRes = await requestJson(
    'POST',
    '/api/v1/users',
    {
      name: 'Temp Ground Officer',
      email: teamEmail,
      password: 'TempPassword1',
      role: 'GROUND_TEAM',
      localityId: indiranagar.id,
    },
    admin.tokens.accessToken
  );
  assert.equal(createRes.statusCode, 201);
  const createdUser = createRes.body.data.user;
  assert.equal(createdUser.role, 'GROUND_TEAM');

  // Login as created user
  const userLogin = await loginAs(teamEmail, 'TempPassword1');

  // Refresh token rotation works
  const refreshRes = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: userLogin.tokens.refreshToken,
  });
  assert.equal(refreshRes.statusCode, 200);
  const rotatedTokens = refreshRes.body.data.tokens;
  assert.notEqual(rotatedTokens.refreshToken, userLogin.tokens.refreshToken);

  // Old refresh token replay fails
  const replayRes = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: userLogin.tokens.refreshToken,
  });
  assert.equal(replayRes.statusCode, 401);

  // Re-login after reuse detection revoked sessions, then test password change
  const secondLogin = await loginAs(teamEmail, 'TempPassword1');
  const changePwRes = await requestJson(
    'PATCH',
    '/api/v1/auth/change-password',
    {
      currentPassword: 'TempPassword1',
      newPassword: 'NewPassword2',
    },
    secondLogin.tokens.accessToken
  );
  assert.equal(changePwRes.statusCode, 200);

  // Old refresh token revoked by password change
  const afterPwRefresh = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: secondLogin.tokens.refreshToken,
  });
  assert.equal(afterPwRefresh.statusCode, 401);

  // Login with new password & test logout revocation
  const thirdLogin = await loginAs(teamEmail, 'NewPassword2');
  const logoutRes = await requestJson(
    'POST',
    '/api/v1/auth/logout',
    { refreshToken: thirdLogin.tokens.refreshToken },
    thirdLogin.tokens.accessToken
  );
  assert.equal(logoutRes.statusCode, 200);

  const afterLogoutRefresh = await requestJson('POST', '/api/v1/auth/refresh', {
    refreshToken: thirdLogin.tokens.refreshToken,
  });
  assert.equal(afterLogoutRefresh.statusCode, 401);

  // Admin deactivates user -> access blocked
  const deactivateRes = await requestJson(
    'PATCH',
    `/api/v1/users/${createdUser.id}/status`,
    { isActive: false },
    admin.tokens.accessToken
  );
  assert.equal(deactivateRes.statusCode, 200);
  assert.equal(deactivateRes.body.data.user.isActive, false);

  const blockedMeRes = await requestJson(
    'GET',
    '/api/v1/auth/me',
    null,
    thirdLogin.tokens.accessToken
  );
  assert.equal(blockedMeRes.statusCode, 403);

  const blockedLoginRes = await requestJson('POST', '/api/v1/auth/login', {
    email: teamEmail,
    password: 'NewPassword2',
  });
  assert.equal(blockedLoginRes.statusCode, 403);

  // Admin reactivates user & updates role to CITIZEN
  const reactivateRes = await requestJson(
    'PATCH',
    `/api/v1/users/${createdUser.id}/status`,
    { isActive: true },
    admin.tokens.accessToken
  );
  assert.equal(reactivateRes.statusCode, 200);

  const roleUpdateRes = await requestJson(
    'PATCH',
    `/api/v1/users/${createdUser.id}/role`,
    { role: 'CITIZEN', localityId: indiranagar.id },
    admin.tokens.accessToken
  );
  assert.equal(roleUpdateRes.statusCode, 200);
  assert.equal(roleUpdateRes.body.data.user.role, 'CITIZEN');
});
