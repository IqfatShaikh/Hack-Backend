import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');

let server;
let baseUrl;
const createdUserEmails = [];
const createdLocalityNames = [];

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
  if (createdLocalityNames.length > 0) {
    await prisma.locality.updateMany({
      where: { name: { in: createdLocalityNames } },
      data: { localityHeadId: null },
    });
  }

  if (createdUserEmails.length > 0) {
    const users = await prisma.user.findMany({
      where: { email: { in: createdUserEmails } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    if (ids.length > 0) {
      await prisma.refreshToken.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  if (createdLocalityNames.length > 0) {
    await prisma.locality.deleteMany({
      where: { name: { in: createdLocalityNames } },
    });
  }

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

test('Phase 3 (1-5): Admin creates locality, Locality Head, Ground Team, updates locality, and assigns roles/localities', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const token = admin.tokens.accessToken;
  const suffix = Date.now();

  const locName = `Jayanagar Phase 3 Zone ${suffix}`;
  createdLocalityNames.push(locName);

  // 3. Admin creates locality
  const createLocRes = await requestJson(
    'POST',
    '/api/v1/localities',
    {
      name: locName,
      description: 'Test water distribution locality for Phase 3.',
    },
    token
  );
  assert.equal(createLocRes.statusCode, 201);
  const newLocality = createLocRes.body.data.locality;
  assert.equal(newLocality.name, locName);

  // Admin updates locality info
  const updateLocRes = await requestJson(
    'PATCH',
    `/api/v1/localities/${newLocality.id}`,
    { description: 'Updated Jayanagar smart water zone.' },
    token
  );
  assert.equal(updateLocRes.statusCode, 200);
  assert.equal(updateLocRes.body.data.locality.description, 'Updated Jayanagar smart water zone.');

  // 1. Admin creates Locality Head (initially assigned to Indiranagar, then reassigned to new locality)
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const whitefield = await prisma.locality.findUnique({ where: { name: 'Whitefield Sector 2' } });
  const headEmail = `head.p3.${suffix}@aquanex.io`;
  const teamEmail = `team.p3.${suffix}@aquanex.io`;
  createdUserEmails.push(headEmail, teamEmail);

  const createHeadRes = await requestJson(
    'POST',
    '/api/v1/users',
    {
      name: 'Neha Rao',
      email: headEmail,
      password: 'Password@123',
      phone: `+9197${String(suffix).slice(-8)}`,
      role: 'LOCALITY_HEAD',
      localityId: whitefield.id,
    },
    token
  );
  assert.equal(createHeadRes.statusCode, 201);
  const headUser = createHeadRes.body.data.user;
  assert.equal(headUser.role, 'LOCALITY_HEAD');

  // 4. Admin assigns Locality Head to newly created locality (transactional)
  const assignHeadRes = await requestJson(
    'PATCH',
    `/api/v1/localities/${newLocality.id}/assign-head`,
    { localityHeadId: headUser.id },
    token
  );
  assert.equal(assignHeadRes.statusCode, 200);
  assert.equal(assignHeadRes.body.data.locality.localityHeadId, headUser.id);

  // Verify user's localityId also updated cleanly in transaction
  const headCheckRes = await requestJson('GET', `/api/v1/users/${headUser.id}`, null, token);
  assert.equal(headCheckRes.statusCode, 200);
  assert.equal(headCheckRes.body.data.user.localityId, newLocality.id);

  // 2. Admin creates Ground Team member in Indiranagar
  const createTeamRes = await requestJson(
    'POST',
    '/api/v1/users',
    {
      name: 'Arjun Patel',
      email: teamEmail,
      password: 'Password@123',
      role: 'GROUND_TEAM',
      localityId: indiranagar.id,
    },
    token
  );
  assert.equal(createTeamRes.statusCode, 201);
  const teamUser = createTeamRes.body.data.user;
  assert.equal(teamUser.role, 'GROUND_TEAM');

  // 5. Admin assigns Ground Team member to the new locality via PATCH /api/v1/users/:id
  const assignTeamRes = await requestJson(
    'PATCH',
    `/api/v1/users/${teamUser.id}`,
    { localityId: newLocality.id, name: 'Arjun Patel Senior' },
    token
  );
  assert.equal(assignTeamRes.statusCode, 200);
  assert.equal(assignTeamRes.body.data.user.localityId, newLocality.id);
  assert.equal(assignTeamRes.body.data.user.name, 'Arjun Patel Senior');

  // Admin filters & searches users (by role, localityId, and search query)
  const searchRes = await requestJson(
    'GET',
    `/api/v1/users?role=GROUND_TEAM&localityId=${newLocality.id}&search=Arjun`,
    null,
    token
  );
  assert.equal(searchRes.statusCode, 200);
  assert.equal(searchRes.body.data.users.length, 1);
  assert.equal(searchRes.body.data.users[0].email, teamEmail);
});

test('Phase 3 (6-7): Locality Head accesses own locality & Ground Team, blocked from other localities', async () => {
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const token = indiraHead.tokens.accessToken;

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });
  const koramangalaUser = await prisma.user.findUnique({ where: { email: 'team.koramangala@aquanex.io' } });

  // 6. Access own locality list & details
  const listLocRes = await requestJson('GET', '/api/v1/localities', null, token);
  assert.equal(listLocRes.statusCode, 200);
  assert.equal(listLocRes.body.data.localities.length, 1);
  assert.equal(listLocRes.body.data.localities[0].id, indiranagar.id);

  const ownLocRes = await requestJson('GET', `/api/v1/localities/${indiranagar.id}`, null, token);
  assert.equal(ownLocRes.statusCode, 200);
  assert.equal(ownLocRes.body.data.locality.id, indiranagar.id);

  // View Ground Team members in own locality
  const ownTeamRes = await requestJson('GET', '/api/v1/users?role=GROUND_TEAM', null, token);
  assert.equal(ownTeamRes.statusCode, 200);
  assert.ok(ownTeamRes.body.data.users.length >= 1);
  assert.ok(ownTeamRes.body.data.users.every((u) => u.localityId === indiranagar.id));

  // 7. Attempt to access another locality -> 403 Forbidden
  const otherLocRes = await requestJson('GET', `/api/v1/localities/${koramangala.id}`, null, token);
  assert.equal(otherLocRes.statusCode, 403);

  const otherUserRes = await requestJson('GET', `/api/v1/users/${koramangalaUser.id}`, null, token);
  assert.equal(otherUserRes.statusCode, 403);
});

test('Phase 3 (8-9): Citizen and Ground Team privacy & administrative access enforcement', async () => {
  const citizen = await loginAs('citizen.ananya@aquanex.io');
  const groundTeam = await loginAs('team.indiranagar@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });
  const otherUser = await prisma.user.findUnique({ where: { email: 'citizen.karthik@aquanex.io' } });

  // 8. Citizen blocked from user-management & admin locality endpoints
  assert.equal((await requestJson('GET', '/api/v1/users', null, citizen.tokens.accessToken)).statusCode, 403);
  assert.equal((await requestJson('GET', `/api/v1/users/${otherUser.id}`, null, citizen.tokens.accessToken)).statusCode, 403);
  assert.equal(
    (await requestJson('PATCH', `/api/v1/users/${otherUser.id}`, { name: 'Hack' }, citizen.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('POST', '/api/v1/localities', { name: 'Illegal Zone' }, citizen.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('GET', `/api/v1/localities/${koramangala.id}`, null, citizen.tokens.accessToken)).statusCode,
    403
  );

  // Citizen CAN view their own registered locality without exposing other users' private info
  const citizenLocRes = await requestJson('GET', `/api/v1/localities/${indiranagar.id}`, null, citizen.tokens.accessToken);
  assert.equal(citizenLocRes.statusCode, 200);
  assert.equal(citizenLocRes.body.data.locality.users, undefined);

  // 9. Ground Team blocked from admin user & locality mutations
  assert.equal((await requestJson('GET', '/api/v1/users', null, groundTeam.tokens.accessToken)).statusCode, 403);
  assert.equal(
    (await requestJson('POST', '/api/v1/users', { name: 'X', email: 'x@x.io', password: 'Password@1', role: 'CITIZEN' }, groundTeam.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('PATCH', `/api/v1/localities/${indiranagar.id}`, { description: 'X' }, groundTeam.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('PATCH', `/api/v1/localities/${indiranagar.id}/assign-head`, { localityHeadId: null }, groundTeam.tokens.accessToken)).statusCode,
    403
  );

  // Ground Team CAN view their assigned locality & permitted team info (no emails/phones)
  const teamLocRes = await requestJson('GET', `/api/v1/localities/${indiranagar.id}`, null, groundTeam.tokens.accessToken);
  assert.equal(teamLocRes.statusCode, 200);
  assert.ok(Array.isArray(teamLocRes.body.data.locality.users));
  assert.equal(teamLocRes.body.data.locality.users[0]?.email, undefined);
});

test('Phase 3 (10-12): Unauthorized role/status/locality changes blocked, activation/deactivation, and profile updates', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const citizen = await loginAs('citizen.ananya@aquanex.io');
  const localityHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });

  // 10. Users attempting unauthorized role, status, or locality changes on /users/me -> 403
  const selfRoleRes = await requestJson(
    'PATCH',
    '/api/v1/users/me',
    { role: 'ADMIN' },
    citizen.tokens.accessToken
  );
  assert.equal(selfRoleRes.statusCode, 403);

  const selfStatusRes = await requestJson(
    'PATCH',
    '/api/v1/users/me',
    { isActive: false },
    localityHead.tokens.accessToken
  );
  assert.equal(selfStatusRes.statusCode, 403);

  const selfLocalityRes = await requestJson(
    'PATCH',
    '/api/v1/users/me',
    { localityId: koramangala.id },
    localityHead.tokens.accessToken
  );
  assert.equal(selfLocalityRes.statusCode, 403);

  // Admin cannot deactivate or downgrade themselves
  const adminSelfDeactivate = await requestJson(
    'PATCH',
    `/api/v1/users/${admin.user.id}/status`,
    { isActive: false },
    admin.tokens.accessToken
  );
  assert.equal(adminSelfDeactivate.statusCode, 400);

  // 12. Valid profile updates on GET/PATCH /api/v1/users/me (Citizen & Locality Head)
  const meBefore = await requestJson('GET', '/api/v1/users/me', null, citizen.tokens.accessToken);
  assert.equal(meBefore.statusCode, 200);
  const originalCitizenName = meBefore.body.data.user.name;

  const updateCitizenProfile = await requestJson(
    'PATCH',
    '/api/v1/users/me',
    { name: 'Ananya Verma Updated' },
    citizen.tokens.accessToken
  );
  assert.equal(updateCitizenProfile.statusCode, 200);
  assert.equal(updateCitizenProfile.body.data.user.name, 'Ananya Verma Updated');

  // Restore original seeded name
  await requestJson(
    'PATCH',
    '/api/v1/users/me',
    { name: originalCitizenName },
    citizen.tokens.accessToken
  );

  // 11. Account activation and deactivation
  const suffix = Date.now();
  const tempEmail = `citizen.status.${suffix}@aquanex.io`;
  createdUserEmails.push(tempEmail);

  const regRes = await requestJson('POST', '/api/v1/auth/register', {
    name: 'Status Test Citizen',
    email: tempEmail,
    password: 'Password@123',
  });
  assert.equal(regRes.statusCode, 201);
  const tempUser = regRes.body.data.user;
  const tempToken = regRes.body.data.tokens.accessToken;

  const deactivateRes = await requestJson(
    'PATCH',
    `/api/v1/users/${tempUser.id}/status`,
    { isActive: false },
    admin.tokens.accessToken
  );
  assert.equal(deactivateRes.statusCode, 200);
  assert.equal(deactivateRes.body.data.user.isActive, false);

  const blockedRes = await requestJson('GET', '/api/v1/users/me', null, tempToken);
  assert.equal(blockedRes.statusCode, 403);

  const activateRes = await requestJson(
    'PATCH',
    `/api/v1/users/${tempUser.id}/status`,
    { isActive: true },
    admin.tokens.accessToken
  );
  assert.equal(activateRes.statusCode, 200);
  assert.equal(activateRes.body.data.user.isActive, true);

  const restoredLogin = await loginAs(tempEmail, 'Password@123');
  assert.equal(restoredLogin.user.isActive, true);
});
