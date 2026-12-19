import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { COUNTER_COLLECTIONS, allocateSequenceIds, getNextSequenceId } = await import('../src/utils/idGenerator.js');

let server;
let baseUrl;
const createdNotificationIds = [];
const createdAnnouncementKeys = [];
const createdIncidentIds = [];
const createdBookingIds = [];
const createdTankerIds = [];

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
  if (createdNotificationIds.length > 0) {
    await prisma.notification.deleteMany({
      where: { id: { in: createdNotificationIds } },
    });
  }

  if (createdAnnouncementKeys.length > 0) {
    await prisma.notification.deleteMany({
      where: { announcementKey: { in: createdAnnouncementKeys } },
    });
  }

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

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

test('Phase 6 (1-21): Listing, pagination, filtering, search, unread counts, read management & soft-archiving', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');
  const tokenA = ananya.tokens.accessToken;
  const tokenK = karthik.tokens.accessToken;
  const tag = `P6TAG-${Date.now()}`;

  // Seed isolated notifications for Ananya & Karthik
  const [nId1, nId2, nId3, kId1] = await allocateSequenceIds(
    prisma,
    COUNTER_COLLECTIONS.NOTIFICATIONS,
    4
  );
  const n1 = await prisma.notification.create({
    data: {
      id: nId1,
      recipientId: ananya.user.id,
      title: `${tag} First Incident Alert`,
      message: 'Pipeline leak reported in your area.',
      eventType: 'INCIDENT_REPORTED',
      isRead: false,
      archivedAt: null,
      createdAt: new Date(Date.now() - 60_000),
    },
  });
  const n2 = await prisma.notification.create({
    data: {
      id: nId2,
      recipientId: ananya.user.id,
      title: `${tag} Tanker Update`,
      message: 'Your water tanker is dispatched.',
      eventType: 'TANKER_DISPATCHED',
      isRead: false,
      archivedAt: null,
      createdAt: new Date(Date.now() - 30_000),
    },
  });
  const n3 = await prisma.notification.create({
    data: {
      id: nId3,
      recipientId: ananya.user.id,
      title: `${tag} Resolved Alert`,
      message: 'Incident resolved cleanly.',
      eventType: 'INCIDENT_STATUS_CHANGED',
      isRead: true,
      archivedAt: null,
      createdAt: new Date(),
    },
  });
  const k1 = await prisma.notification.create({
    data: {
      id: kId1,
      recipientId: karthik.user.id,
      title: `${tag} Karthik Private`,
      message: 'Private notification for Karthik only.',
      eventType: 'TANKER_BOOKED',
      isRead: false,
      archivedAt: null,
    },
  });
  createdNotificationIds.push(n1.id, n2.id, n3.id, k1.id);

  // 1 & 2. Retrieve notifications latest first
  const listRes = await requestJson('GET', `/api/v1/notifications?search=${tag}`, null, tokenA);
  assert.equal(listRes.statusCode, 200);
  assert.deepEqual(
    listRes.body.data.notifications.map((n) => n.id),
    [n3.id, n2.id, n1.id]
  );

  // 3. Pagination works
  const page1 = await requestJson('GET', `/api/v1/notifications?search=${tag}&page=1&limit=2`, null, tokenA);
  assert.equal(page1.statusCode, 200);
  assert.equal(page1.body.data.notifications.length, 2);
  assert.equal(page1.body.data.pagination.total, 3);
  assert.equal(page1.body.data.pagination.totalPages, 2);

  // 4. Read/unread filtering works
  const unreadFilter = await requestJson('GET', `/api/v1/notifications?search=${tag}&isRead=false`, null, tokenA);
  assert.equal(unreadFilter.body.data.notifications.length, 2);

  // 5. Event type filtering works
  const typeFilter = await requestJson(
    'GET',
    `/api/v1/notifications?search=${tag}&type=TANKER_DISPATCHED`,
    null,
    tokenA
  );
  assert.equal(typeFilter.body.data.notifications.length, 1);
  assert.equal(typeFilter.body.data.notifications[0].id, n2.id);

  // 6. Date filtering works & invalid range rejected
  const todayStr = new Date().toISOString().slice(0, 10);
  const dateFilter = await requestJson(
    'GET',
    `/api/v1/notifications?search=${tag}&startDate=${todayStr}&endDate=${todayStr}`,
    null,
    tokenA
  );
  assert.equal(dateFilter.statusCode, 200);
  assert.equal(dateFilter.body.data.notifications.length, 3);

  const badDateRange = await requestJson(
    'GET',
    '/api/v1/notifications?startDate=2026-12-31&endDate=2026-12-01',
    null,
    tokenA
  );
  assert.equal(badDateRange.statusCode, 400);

  // 9. User cannot retrieve another user's notification -> 404
  const crossGet = await requestJson('GET', `/api/v1/notifications/${k1.id}`, null, tokenA);
  assert.equal(crossGet.statusCode, 404);

  // 14. Unread count accurate
  const countBefore = await requestJson('GET', '/api/v1/notifications/unread-count', null, tokenA);
  assert.equal(countBefore.statusCode, 200);
  const initialUnread = countBefore.body.data.unreadCount;
  assert.ok(initialUnread >= 2);

  // 10 & 15. Mark own notification as read & unread count decreases
  const markOneRes = await requestJson('PATCH', `/api/v1/notifications/${n1.id}/read`, null, tokenA);
  assert.equal(markOneRes.statusCode, 200);
  assert.equal(markOneRes.body.data.notification.isRead, true);

  const countAfterOne = await requestJson('GET', '/api/v1/notifications/unread-count', null, tokenA);
  assert.equal(countAfterOne.body.data.unreadCount, initialUnread - 1);

  // 11. User cannot mark another user's notification as read -> 404
  const crossMark = await requestJson('PATCH', `/api/v1/notifications/${k1.id}/read`, null, tokenA);
  assert.equal(crossMark.statusCode, 404);

  // 17-21. Soft-archive own notification, cannot archive other's, row preserved in DB, excluded from listing & unread count
  const archiveCross = await requestJson('DELETE', `/api/v1/notifications/${k1.id}`, null, tokenA);
  assert.equal(archiveCross.statusCode, 404);

  const archiveOwn = await requestJson('DELETE', `/api/v1/notifications/${n2.id}`, null, tokenA);
  assert.equal(archiveOwn.statusCode, 200);
  assert.ok(archiveOwn.body.data.notification.archivedAt);

  // Row still exists in MySQL (not physically deleted)
  const dbRow = await prisma.notification.findUnique({ where: { id: n2.id } });
  assert.ok(dbRow);
  assert.ok(dbRow.archivedAt);

  // Archived excluded from listing, single GET, unread count, and mark-as-read
  const afterArchiveList = await requestJson('GET', `/api/v1/notifications?search=${tag}`, null, tokenA);
  assert.ok(!afterArchiveList.body.data.notifications.some((n) => n.id === n2.id));

  assert.equal((await requestJson('GET', `/api/v1/notifications/${n2.id}`, null, tokenA)).statusCode, 404);
  assert.equal((await requestJson('PATCH', `/api/v1/notifications/${n2.id}/read`, null, tokenA)).statusCode, 400);

  const countAfterArchive = await requestJson('GET', '/api/v1/notifications/unread-count', null, tokenA);
  assert.equal(countAfterArchive.body.data.unreadCount, initialUnread - 2);

  // 12 & 13. Mark all as read affects only Ananya, not Karthik
  const kUnreadBefore = await requestJson('GET', '/api/v1/notifications/unread-count', null, tokenK);
  const markAllRes = await requestJson('PATCH', '/api/v1/notifications/read-all', null, tokenA);
  assert.equal(markAllRes.statusCode, 200);

  const aUnreadAfter = await requestJson('GET', '/api/v1/notifications/unread-count', null, tokenA);
  assert.equal(aUnreadAfter.body.data.unreadCount, 0);

  const kUnreadAfter = await requestJson('GET', '/api/v1/notifications/unread-count', null, tokenK);
  assert.equal(kUnreadAfter.body.data.unreadCount, kUnreadBefore.body.data.unreadCount);
});

test('Phase 6 (20, 22-38): Admin announcements, audience targeting, preview, isolation & safe archiving', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const citizen = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // 22-24. Non-Admins cannot create or view announcements -> 403
  for (const userAuth of [citizen, indiraHead, indiraTeam]) {
    const postRes = await requestJson(
      'POST',
      '/api/v1/notifications/announcements',
      {
        title: 'Unauthorized Notice',
        message: 'Should be blocked.',
        targetAudience: 'ALL',
      },
      userAuth.tokens.accessToken
    );
    assert.equal(postRes.statusCode, 403);

    const getRes = await requestJson(
      'GET',
      '/api/v1/notifications/announcements',
      null,
      userAuth.tokens.accessToken
    );
    assert.equal(getRes.statusCode, 403);
  }

  // 30-31. Invalid roles and non-existent localityIds rejected -> 400
  const invalidRoleRes = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'Bad Role',
      message: 'Invalid role should fail.',
      targetAudience: 'ROLES',
      roles: ['SUPERUSER'],
    },
    admin.tokens.accessToken
  );
  assert.equal(invalidRoleRes.statusCode, 400);

  const invalidLocRes = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'Bad Locality',
      message: 'Non-existent locality should fail.',
      targetAudience: 'LOCALITIES',
      localityIds: [999999],
    },
    admin.tokens.accessToken
  );
  assert.equal(invalidLocRes.statusCode, 400);

  // 32. Preview returns exact recipientCount without inserting records
  const countRowsBefore = await prisma.notification.count();
  const previewRes = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'Planned Maintenance Notice',
      message: 'Scheduled overhead tank cleaning tomorrow 6 AM - 9 AM.',
      targetAudience: 'ROLES_AND_LOCALITIES',
      roles: ['CITIZEN', 'GROUND_TEAM'],
      localityIds: [indiranagar.id],
      previewOnly: true,
    },
    admin.tokens.accessToken
  );
  assert.equal(previewRes.statusCode, 200);
  assert.equal(previewRes.body.data.previewOnly, true);
  assert.ok(previewRes.body.data.recipientCount >= 2);
  assert.equal(await prisma.notification.count(), countRowsBefore);

  // 25-29, 33-35. Create ROLES_AND_LOCALITIES announcement and verify shared announcementKey & createdById
  const createAnnRes = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'Planned Maintenance Notice',
      message: 'Scheduled overhead tank cleaning tomorrow 6 AM - 9 AM.',
      targetAudience: 'ROLES_AND_LOCALITIES',
      roles: ['CITIZEN', 'GROUND_TEAM'],
      localityIds: [indiranagar.id],
    },
    admin.tokens.accessToken
  );
  assert.equal(createAnnRes.statusCode, 201);
  const ann1 = createAnnRes.body.data.announcement;
  createdAnnouncementKeys.push(ann1.announcementKey);
  assert.equal(ann1.recipientCount, previewRes.body.data.recipientCount);
  assert.equal(ann1.createdById, admin.user.id);

  const annRows = await prisma.notification.findMany({
    where: { announcementKey: ann1.announcementKey },
  });
  assert.equal(annRows.length, ann1.recipientCount);
  assert.ok(annRows.every((r) => r.createdById === admin.user.id && r.eventType === 'SYSTEM'));

  // No duplicate recipients in the same announcement
  const uniqueRecipients = new Set(annRows.map((r) => r.recipientId));
  assert.equal(uniqueRecipients.size, annRows.length);

  // 20. Archiving one recipient's announcement copy does NOT archive other recipients' copies
  const citizenCopy = annRows.find((r) => r.recipientId === citizen.user.id);
  const teamCopy = annRows.find((r) => r.recipientId === indiraTeam.user.id);
  assert.ok(citizenCopy && teamCopy);

  await requestJson('DELETE', `/api/v1/notifications/${citizenCopy.id}`, null, citizen.tokens.accessToken);
  const teamCopyAfter = await prisma.notification.findUnique({ where: { id: teamCopy.id } });
  assert.equal(teamCopyAfter.archivedAt, null);

  // Test ALL, ROLES, and LOCALITIES targeting
  const allAnn = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'System-Wide Water Conservation Notice',
      message: 'Please report pipe leaks promptly via AQUANEX.',
      targetAudience: 'ALL',
    },
    admin.tokens.accessToken
  );
  assert.equal(allAnn.statusCode, 201);
  createdAnnouncementKeys.push(allAnn.body.data.announcement.announcementKey);

  const rolesAnn = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'Locality Head Coordination Brief',
      message: 'Weekly water reserve review at 4 PM.',
      targetAudience: 'ROLES',
      roles: ['LOCALITY_HEAD'],
    },
    admin.tokens.accessToken
  );
  assert.equal(rolesAnn.statusCode, 201);
  createdAnnouncementKeys.push(rolesAnn.body.data.announcement.announcementKey);

  const locAnn = await requestJson(
    'POST',
    '/api/v1/notifications/announcements',
    {
      title: 'Indiranagar Sector Alert',
      message: 'Pressure testing scheduled tonight.',
      targetAudience: 'LOCALITIES',
      localityIds: [indiranagar.id],
    },
    admin.tokens.accessToken
  );
  assert.equal(locAnn.statusCode, 201);
  createdAnnouncementKeys.push(locAnn.body.data.announcement.announcementKey);

  // 36-37. Create private operational SYSTEM notification (announcementKey = null) & ensure it NEVER leaks into announcement history
  const privateNotifId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.NOTIFICATIONS);
  const privateSystemNotif = await prisma.notification.create({
    data: {
      id: privateNotifId,
      recipientId: citizen.user.id,
      title: 'Private Booking Rejection #999',
      message: 'Private operational rejection message.',
      eventType: 'SYSTEM',
      announcementKey: null,
      archivedAt: null,
    },
  });
  createdNotificationIds.push(privateSystemNotif.id);

  const historyRes = await requestJson(
    'GET',
    '/api/v1/notifications/announcements?page=1&limit=20',
    null,
    admin.tokens.accessToken
  );
  assert.equal(historyRes.statusCode, 200);
  const keysInHistory = historyRes.body.data.announcements.map((a) => a.announcementKey);
  assert.ok(keysInHistory.includes(ann1.announcementKey));
  assert.ok(keysInHistory.every((k) => typeof k === 'string' && k.startsWith('ANN-')));
  assert.ok(
    !historyRes.body.data.announcements.some((a) => a.title === 'Private Booking Rejection #999')
  );
});

test('Phase 6 (39-45): Centralized notification integration with incidents, assignments & tanker bookings', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // 39-41. Incident creation -> assignment -> resolution
  const incRes = await requestJson(
    'POST',
    '/api/v1/incidents',
    {
      category: 'PIPE_LEAK',
      description: 'Phase 6 integration check: valve leak near 10th Main.',
      latitude: 12.978,
      longitude: 77.641,
      address: '10th Main, Indiranagar Zone 4',
      localityId: indiranagar.id,
    },
    ananya.tokens.accessToken
  );
  assert.equal(incRes.statusCode, 201);
  const incId = incRes.body.data.incident.id;
  createdIncidentIds.push(incId);

  const headIncNotif = await prisma.notification.findFirst({
    where: { recipientId: indiraHead.user.id, eventType: 'INCIDENT_REPORTED', relatedRecordId: incId },
  });
  assert.ok(headIncNotif);
  assert.equal(headIncNotif.announcementKey, null);

  const assignRes = await requestJson(
    'POST',
    `/api/v1/incidents/${incId}/assign`,
    { groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(assignRes.statusCode, 201);
  const assignId = assignRes.body.data.assignment.id;

  const teamAssignNotif = await prisma.notification.findFirst({
    where: { recipientId: indiraTeam.user.id, eventType: 'ASSIGNMENT_CREATED', relatedRecordId: assignId },
  });
  assert.ok(teamAssignNotif);
  assert.equal(teamAssignNotif.announcementKey, null);

  await requestJson(
    'POST',
    `/api/v1/assignments/${assignId}/inspection`,
    { inspectionNotes: 'Replaced worn gasket.', repairSummary: 'No leak.', markCompleted: true },
    indiraTeam.tokens.accessToken
  );
  await requestJson(
    'PATCH',
    `/api/v1/incidents/${incId}/status`,
    { status: 'RESOLVED', note: 'Verified resolved.' },
    indiraHead.tokens.accessToken
  );

  const citizenResolvedNotif = await prisma.notification.findFirst({
    where: { recipientId: ananya.user.id, eventType: 'INCIDENT_STATUS_CHANGED', relatedRecordId: incId },
  });
  assert.ok(citizenResolvedNotif);
  assert.equal(citizenResolvedNotif.announcementKey, null);

  // 42-45. Tanker booking -> approve -> assign -> dispatch -> delivery + rejection
  const suffix = Date.now();
  const tankerRes = await requestJson(
    'POST',
    '/api/v1/tankers',
    {
      tankerName: `AQX-P6-TANK-${suffix}`,
      capacity: 6000,
      tankerType: 'POTABLE',
      localityId: indiranagar.id,
    },
    admin.tokens.accessToken
  );
  assert.equal(tankerRes.statusCode, 201);
  const tankerId = tankerRes.body.data.tanker.id;
  createdTankerIds.push(tankerId);

  const bk1Res = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 3000,
      deliveryAddress: 'Phase 6 Test Address, Indiranagar',
      requestedDate: '2026-12-24',
      requestedTime: '09:00',
      reason: 'Phase 6 notification integration test.',
    },
    ananya.tokens.accessToken
  );
  assert.equal(bk1Res.statusCode, 201);
  const bk1Id = bk1Res.body.data.booking.id;
  createdBookingIds.push(bk1Id);

  await requestJson('POST', `/api/v1/bookings/${bk1Id}/approve`, {}, indiraHead.tokens.accessToken);
  await requestJson(
    'POST',
    `/api/v1/bookings/${bk1Id}/assign`,
    { tankerId, groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  await requestJson('POST', `/api/v1/bookings/${bk1Id}/dispatch`, {}, indiraTeam.tokens.accessToken);
  await requestJson(
    'POST',
    `/api/v1/bookings/${bk1Id}/delivery`,
    { deliveredQuantity: 3000, remarks: 'Delivered cleanly.' },
    indiraTeam.tokens.accessToken
  );

  const deliveredNotif = await prisma.notification.findFirst({
    where: { recipientId: ananya.user.id, eventType: 'TANKER_DELIVERED', relatedRecordId: bk1Id },
  });
  assert.ok(deliveredNotif);
  assert.equal(deliveredNotif.announcementKey, null);

  // Rejection notification uses SYSTEM with announcementKey = null
  const bk2Res = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 2000,
      deliveryAddress: 'Phase 6 Reject Test, Indiranagar',
      requestedDate: '2026-12-25',
      requestedTime: '12:00',
      reason: 'Testing rejection notification.',
    },
    ananya.tokens.accessToken
  );
  const bk2Id = bk2Res.body.data.booking.id;
  createdBookingIds.push(bk2Id);

  await requestJson(
    'POST',
    `/api/v1/bookings/${bk2Id}/reject`,
    { reason: 'Maintenance blackout window.' },
    indiraHead.tokens.accessToken
  );

  const rejectNotif = await prisma.notification.findFirst({
    where: { recipientId: ananya.user.id, eventType: 'SYSTEM', relatedRecordId: bk2Id },
  });
  assert.ok(rejectNotif);
  assert.equal(rejectNotif.announcementKey, null);
});
