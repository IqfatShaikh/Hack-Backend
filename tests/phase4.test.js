import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_UPLOAD_DIR = path.resolve(__dirname, '../uploads/incidents');

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');

let server;
let baseUrl;
const createdIncidentIds = [];
const uploadedLocalFilenames = [];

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

const uploadMultipart = async (urlPath, formData, token) => {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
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
              ? [
                  {
                    eventType: 'ASSIGNMENT_CREATED',
                    relatedRecordId: { in: assignmentIds },
                  },
                ]
              : []),
          ],
        },
      });

      await prisma.incidentMedia.deleteMany({
        where: { incidentId: { in: createdIncidentIds } },
      });
      await prisma.assignment.deleteMany({
        where: { incidentId: { in: createdIncidentIds } },
      });
      await prisma.incident.deleteMany({
        where: { id: { in: createdIncidentIds } },
      });
    }

    for (const fname of uploadedLocalFilenames) {
      await fs.unlink(path.join(LOCAL_UPLOAD_DIR, fname)).catch(() => {});
    }
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDatabase();
  }
});

test('Phase 4 (1-3): Citizen creates leakage report, views own reports, and cannot view other citizens reports', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });

  // 1. Citizen creates leakage report (GPS coordinates, no media required)
  const createRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Major main pipeline leakage flooding sidewalk near metro pillar 44.',
      latitude: 12.9784512,
      longitude: 77.6408123,
      address: 'CMH Road, Indiranagar Zone 4',
      locationSource: 'GPS',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );

  assert.equal(createRes.statusCode, 201);
  const ananyaIncident = createRes.body.data.incident;
  createdIncidentIds.push(ananyaIncident.id);
  assert.equal(ananyaIncident.status, 'SUBMITTED');
  assert.equal(ananyaIncident.reporterId, ananya.user.id);
  assert.equal(ananyaIncident.locationSource, 'GPS');

  // Second citizen creates damaged pipeline report in Koramangala (manual map location)
  const karthikCreateRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'DAMAGED_PIPELINE',
      description: 'Cracked PVC feeder pipe visible near junction box.',
      latitude: 12.9311223,
      longitude: 77.6244556,
      address: 'Koramangala 3rd Block Main',
      locationSource: 'MANUAL',
      localityId: koramangala.id,
    },
    karthik.tokens.accessToken
  );
  assert.equal(karthikCreateRes.statusCode, 201);
  const karthikIncident = karthikCreateRes.body.data.incident;
  createdIncidentIds.push(karthikIncident.id);

  // 2. Citizen views their own reports
  const myListRes = await requestJson('GET', '/api/v1/incidents', null, ananya.tokens.accessToken);
  assert.equal(myListRes.statusCode, 200);
  assert.ok(myListRes.body.data.incidents.some((inc) => inc.id === ananyaIncident.id));
  assert.ok(myListRes.body.data.incidents.every((inc) => inc.reporterId === ananya.user.id));

  const detailRes = await requestJson(
    'GET',
    `/api/v1/incidents/${ananyaIncident.id}`,
    null,
    ananya.tokens.accessToken
  );
  assert.equal(detailRes.statusCode, 200);
  assert.ok(Array.isArray(detailRes.body.data.incident.statusHistory));
  assert.equal(detailRes.body.data.incident.statusHistory[0].newStatus, 'SUBMITTED');

  // 3. Citizen cannot view another citizen's report -> 403
  const forbiddenRes = await requestJson(
    'GET',
    `/api/v1/incidents/${karthikIncident.id}`,
    null,
    ananya.tokens.accessToken
  );
  assert.equal(forbiddenRes.statusCode, 403);
});

test('Phase 4 (4-12 & 14): Full workflow, locality isolation, task isolation, duplicate prevention, status rules & history', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');
  const admin = await loginAs('admin@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const koramangala = await prisma.locality.findUnique({ where: { name: 'Koramangala Block 3' } });

  // Create fresh incident in Indiranagar
  const createRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'DAMAGED_PIPELINE',
      description: 'Burst secondary distribution line causing heavy water loss.',
      latitude: 12.9791234,
      longitude: 77.6419876,
      address: '12th Main, Indiranagar Zone 4',
      locationSource: 'GPS',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(createRes.statusCode, 201);
  const incidentId = createRes.body.data.incident.id;
  createdIncidentIds.push(incidentId);

  // 11. Unauthorized status transitions rejected:
  // Citizen cannot change status -> 403
  const citizenStatusAttempt = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}/status`,
    { status: 'UNDER_REVIEW' },
    ananya.tokens.accessToken
  );
  assert.equal(citizenStatusAttempt.statusCode, 403);

  // Arbitrary skip SUBMITTED -> CLOSED rejected -> 400
  const invalidTransition = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}/status`,
    { status: 'CLOSED' },
    indiraHead.tokens.accessToken
  );
  assert.equal(invalidTransition.statusCode, 400);

  // 4. Locality Head views local incidents, sets priority + internal notes, moves to UNDER_REVIEW
  const headListRes = await requestJson('GET', '/api/v1/incidents', null, indiraHead.tokens.accessToken);
  assert.equal(headListRes.statusCode, 200);
  assert.ok(headListRes.body.data.incidents.some((i) => i.id === incidentId));
  assert.ok(headListRes.body.data.incidents.every((i) => i.localityId === indiranagar.id));

  const reviewUpdateRes = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}`,
    {
      priority: 'CRITICAL',
      internalNotes: 'Confirmed burst near sub-valve B; dispatch team immediately.',
    },
    indiraHead.tokens.accessToken
  );
  assert.equal(reviewUpdateRes.statusCode, 200);
  assert.equal(reviewUpdateRes.body.data.incident.priority, 'CRITICAL');

  const toReviewRes = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}/status`,
    { status: 'UNDER_REVIEW', note: 'Verified location and severity.' },
    indiraHead.tokens.accessToken
  );
  assert.equal(toReviewRes.statusCode, 200);
  assert.equal(toReviewRes.body.data.incident.status, 'UNDER_REVIEW');

  // 5. Locality Head cannot access another locality's incidents -> 403
  const crossLocRes = await requestJson(
    'GET',
    `/api/v1/incidents/${incidentId}`,
    null,
    koramangalaHead.tokens.accessToken
  );
  assert.equal(crossLocRes.statusCode, 403);

  const crossLocQuery = await requestJson(
    'GET',
    `/api/v1/incidents?localityId=${indiranagar.id}`,
    null,
    koramangalaHead.tokens.accessToken
  );
  assert.equal(crossLocQuery.statusCode, 403);

  // 6. Locality Head assigns Ground Team (rejects Ground Team from wrong locality first)
  const wrongTeamAssign = await requestJson(
    'POST',
    `/api/v1/incidents/${incidentId}/assign`,
    { groundTeamId: koramangalaTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(wrongTeamAssign.statusCode, 400);

  const assignRes = await requestJson(
    'POST',
    `/api/v1/incidents/${incidentId}/assign`,
    {
      groundTeamId: indiraTeam.user.id,
      note: 'Bring 150mm coupling sleeve.',
    },
    indiraHead.tokens.accessToken
  );
  assert.equal(assignRes.statusCode, 201);
  const assignmentId = assignRes.body.data.assignment.id;
  assert.equal(assignRes.body.data.assignment.taskStatus, 'ASSIGNED');

  // 14. Duplicate active assignment prevented -> 409 Conflict
  const dupAssignRes = await requestJson(
    'POST',
    `/api/v1/incidents/${incidentId}/assign`,
    { groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(dupAssignRes.statusCode, 409);

  // 7. Ground Team views assigned tasks
  const teamTasksRes = await requestJson('GET', '/api/v1/assignments', null, indiraTeam.tokens.accessToken);
  assert.equal(teamTasksRes.statusCode, 200);
  assert.ok(teamTasksRes.body.data.assignments.some((a) => a.id === assignmentId));
  assert.ok(teamTasksRes.body.data.assignments.every((a) => a.groundTeamId === indiraTeam.user.id));

  // 8. Unrelated Ground Team cannot access this task or incident -> 403
  assert.equal(
    (await requestJson('GET', `/api/v1/assignments/${assignmentId}`, null, koramangalaTeam.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('PATCH', `/api/v1/assignments/${assignmentId}/status`, { taskStatus: 'ACCEPTED' }, koramangalaTeam.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('GET', `/api/v1/incidents/${incidentId}`, null, koramangalaTeam.tokens.accessToken)).statusCode,
    403
  );

  // Ground Team cannot jump incident directly to RESOLVED -> 403
  const teamResolveAttempt = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}/status`,
    { status: 'RESOLVED' },
    indiraTeam.tokens.accessToken
  );
  assert.equal(teamResolveAttempt.statusCode, 403);

  // 9. Ground Team accepts task & submits inspection + completion
  const acceptRes = await requestJson(
    'PATCH',
    `/api/v1/assignments/${assignmentId}/status`,
    { taskStatus: 'ACCEPTED', note: 'Heading to site.' },
    indiraTeam.tokens.accessToken
  );
  assert.equal(acceptRes.statusCode, 200);
  assert.equal(acceptRes.body.data.assignment.taskStatus, 'ACCEPTED');

  const inspectionRes = await requestJson(
    'POST',
    `/api/v1/assignments/${assignmentId}/inspection`,
    {
      inspectionNotes: 'Identified hairline fracture on 150mm CI branch pipe.',
      repairSummary: 'Installed stainless steel repair clamp and pressure tested at 3.1 bar.',
      markCompleted: true,
    },
    indiraTeam.tokens.accessToken
  );
  assert.equal(inspectionRes.statusCode, 200);
  assert.equal(inspectionRes.body.data.assignment.taskStatus, 'COMPLETED');
  assert.ok(inspectionRes.body.data.assignment.inspectedAt);

  // Incident is now AWAITING_VERIFICATION -> Locality Head verifies -> RESOLVED -> CLOSED
  const verifyRes = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}/status`,
    { status: 'RESOLVED', note: 'Verified leak repair and restored line pressure.' },
    indiraHead.tokens.accessToken
  );
  assert.equal(verifyRes.statusCode, 200);
  assert.equal(verifyRes.body.data.incident.status, 'RESOLVED');

  // Verify Citizen got RESOLVED notification
  const citizenNotif = await prisma.notification.findFirst({
    where: {
      recipientId: ananya.user.id,
      eventType: 'INCIDENT_STATUS_CHANGED',
      relatedRecordId: incidentId,
    },
  });
  assert.ok(citizenNotif, 'Expected citizen notification upon incident resolution');

  const closeRes = await requestJson(
    'PATCH',
    `/api/v1/incidents/${incidentId}/status`,
    { status: 'CLOSED', note: 'Closed after 24h stability check.' },
    indiraHead.tokens.accessToken
  );
  assert.equal(closeRes.statusCode, 200);
  assert.equal(closeRes.body.data.incident.status, 'CLOSED');

  // 10. Admin views system-wide incidents with filters
  const adminAllRes = await requestJson(
    'GET',
    `/api/v1/incidents?localityId=${indiranagar.id}&status=CLOSED&priority=CRITICAL`,
    null,
    admin.tokens.accessToken
  );
  assert.equal(adminAllRes.statusCode, 200);
  assert.ok(adminAllRes.body.data.incidents.some((i) => i.id === incidentId));

  const adminUnresolvedRes = await requestJson(
    'GET',
    `/api/v1/incidents?localityId=${koramangala.id}&unresolvedOnly=true`,
    null,
    admin.tokens.accessToken
  );
  assert.equal(adminUnresolvedRes.statusCode, 200);

  // 12. Verify complete incident statusHistory trail
  const finalDetail = await requestJson('GET', `/api/v1/incidents/${incidentId}`, null, admin.tokens.accessToken);
  assert.equal(finalDetail.statusCode, 200);
  const statuses = finalDetail.body.data.incident.statusHistory.map((h) => h.newStatus);
  assert.deepEqual(statuses, [
    'SUBMITTED',
    'UNDER_REVIEW',
    'ASSIGNED',
    'IN_PROGRESS',
    'AWAITING_VERIFICATION',
    'RESOLVED',
    'CLOSED',
  ]);
});

test('Phase 4 (13): Media upload validation and ownership enforcement works for images and videos', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  const createRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Leakage near park gate requiring photo and video evidence.',
      latitude: 12.9775,
      longitude: 77.6401,
      address: 'Park Gate Road, Indiranagar Zone 4',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(createRes.statusCode, 201);
  const incidentId = createRes.body.data.incident.id;
  createdIncidentIds.push(incidentId);

  // 1. Unauthorized citizen cannot upload media to Ananya's incident -> 403
  const unauthForm = new FormData();
  unauthForm.append('file', new Blob([Buffer.from('fake-png')], { type: 'image/png' }), 'test.png');
  const unauthRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    unauthForm,
    karthik.tokens.accessToken
  );
  assert.equal(unauthRes.statusCode, 403);

  // 2. Invalid file type (text/plain) rejected -> 400
  const invalidTypeForm = new FormData();
  invalidTypeForm.append('file', new Blob([Buffer.from('malicious')], { type: 'text/plain' }), 'bad.txt');
  const invalidTypeRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    invalidTypeForm,
    ananya.tokens.accessToken
  );
  assert.equal(invalidTypeRes.statusCode, 400);

  // 3. Missing file rejected -> 400
  const emptyForm = new FormData();
  const emptyRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    emptyForm,
    ananya.tokens.accessToken
  );
  assert.equal(emptyRes.statusCode, 400);

  // 4. Valid image upload succeeds -> 201 and saves metadata in MySQL
  const validImgForm = new FormData();
  validImgForm.append('evidenceStage', 'REPORT');
  validImgForm.append(
    'file',
    new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }),
    'leak-photo.png'
  );
  const validImgRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    validImgForm,
    ananya.tokens.accessToken
  );
  assert.equal(validImgRes.statusCode, 201);
  assert.equal(validImgRes.body.data.media[0].mediaType, 'IMAGE');
  assert.equal(validImgRes.body.data.media[0].mimeType, 'image/png');
  if (validImgRes.body.data.media[0].mediaUrl.startsWith('/uploads/incidents/')) {
    uploadedLocalFilenames.push(path.basename(validImgRes.body.data.media[0].mediaUrl));
  }

  // 5. Valid video upload succeeds -> 201
  const validVidForm = new FormData();
  validVidForm.append('evidenceStage', 'REPORT');
  validVidForm.append(
    'file',
    new Blob(
      [Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])],
      { type: 'video/mp4' }
    ),
    'leak-video.mp4'
  );
  const validVidRes = await uploadMultipart(
    `/api/v1/incidents/${incidentId}/media`,
    validVidForm,
    ananya.tokens.accessToken
  );
  assert.equal(validVidRes.statusCode, 201);
  assert.equal(validVidRes.body.data.media[0].mediaType, 'VIDEO');
  if (validVidRes.body.data.media[0].mediaUrl.startsWith('/uploads/incidents/')) {
    uploadedLocalFilenames.push(path.basename(validVidRes.body.data.media[0].mediaUrl));
  }
});
