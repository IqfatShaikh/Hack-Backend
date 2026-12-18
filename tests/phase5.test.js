import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');

let server;
let baseUrl;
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
  if (createdBookingIds.length > 0) {
    await prisma.statusHistory.deleteMany({
      where: {
        recordType: 'TANKER_BOOKING',
        recordId: { in: createdBookingIds },
      },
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
      where: {
        recordType: 'TANKER_RESOURCE',
        recordId: { in: createdTankerIds },
      },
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

test('Phase 5 (23-25): Admin registers tanker, updates details, and manages availability', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const suffix = Date.now();

  // 23. Admin registers a new tanker
  const regRes = await requestJson(
    'POST',
    '/api/v1/tankers',
    {
      tankerName: `AQX-P5-TANK-${suffix}`,
      capacity: 12000,
      tankerType: 'POTABLE',
      localityId: indiranagar.id,
    },
    admin.tokens.accessToken
  );
  assert.equal(regRes.statusCode, 201);
  const tanker = regRes.body.data.tanker;
  createdTankerIds.push(tanker.id);
  assert.equal(tanker.availabilityStatus, 'AVAILABLE');

  // Duplicate tanker name rejected
  const dupRes = await requestJson(
    'POST',
    '/api/v1/tankers',
    {
      tankerName: `AQX-P5-TANK-${suffix}`,
      capacity: 8000,
      tankerType: 'POTABLE',
      localityId: indiranagar.id,
    },
    admin.tokens.accessToken
  );
  assert.equal(dupRes.statusCode, 409);

  // 24. Admin updates tanker details
  const updateRes = await requestJson(
    'PATCH',
    `/api/v1/tankers/${tanker.id}`,
    { capacity: 14000, tankerType: 'EMERGENCY' },
    admin.tokens.accessToken
  );
  assert.equal(updateRes.statusCode, 200);
  assert.equal(Number(updateRes.body.data.tanker.capacity), 14000);
  assert.equal(updateRes.body.data.tanker.tankerType, 'EMERGENCY');

  // 25. Admin updates tanker availability (MAINTENANCE -> AVAILABLE)
  const maintRes = await requestJson(
    'PATCH',
    `/api/v1/tankers/${tanker.id}/status`,
    { availabilityStatus: 'MAINTENANCE', note: 'Routine valve check.' },
    admin.tokens.accessToken
  );
  assert.equal(maintRes.statusCode, 200);
  assert.equal(maintRes.body.data.tanker.availabilityStatus, 'MAINTENANCE');

  const availRes = await requestJson(
    'PATCH',
    `/api/v1/tankers/${tanker.id}/status`,
    { availabilityStatus: 'AVAILABLE', note: 'Cleared for service.' },
    admin.tokens.accessToken
  );
  assert.equal(availRes.statusCode, 200);
  assert.equal(availRes.body.data.tanker.availabilityStatus, 'AVAILABLE');
});

test('Phase 5 (1-8, 12-13, 32, 34-36): Citizen booking, permissions, rejection, cancellation & history', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const admin = await loginAs('admin@aquanex.io');
  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });

  // Spoofing citizenId in request body is rejected by Zod .strict()
  const spoofAttempt = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      citizenId: karthik.user.id,
      tankerType: 'POTABLE',
      quantity: 3000,
      deliveryAddress: '100 Feet Road, Indiranagar',
      requestedDate: '2026-12-20',
      requestedTime: '09:30',
      reason: 'Low municipal supply pressure.',
    },
    ananya.tokens.accessToken
  );
  assert.equal(spoofAttempt.statusCode, 400);

  // 1 & 2. Citizen creates a booking successfully in PENDING status
  const createRes = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 4000,
      deliveryAddress: '45, 12th Main, Indiranagar Zone 4',
      latitude: 12.9781,
      longitude: 77.6409,
      requestedDate: '2026-12-20',
      requestedTime: '10:00',
      reason: 'Pipeline maintenance outage in residential block.',
    },
    ananya.tokens.accessToken
  );
  assert.equal(createRes.statusCode, 201);
  const booking1 = createRes.body.data.booking;
  createdBookingIds.push(booking1.id);
  assert.equal(booking1.status, 'PENDING');
  assert.equal(booking1.citizenId, ananya.user.id);
  assert.ok(booking1.bookingReference.startsWith('AQX-BK-'));

  // 35. Notification generated for Locality Head
  const headNotif = await prisma.notification.findFirst({
    where: {
      recipientId: indiraHead.user.id,
      eventType: 'TANKER_BOOKED',
      relatedRecordId: booking1.id,
    },
  });
  assert.ok(headNotif, 'Expected notification for Locality Head on new booking');

  // 3. Citizen views own bookings
  const ownList = await requestJson('GET', '/api/v1/bookings', null, ananya.tokens.accessToken);
  assert.equal(ownList.statusCode, 200);
  assert.ok(ownList.body.data.bookings.some((b) => b.id === booking1.id));
  assert.ok(ownList.body.data.bookings.every((b) => b.citizenId === ananya.user.id));

  // 4. Another citizen cannot view Ananya's booking -> 403
  const otherCitizenRes = await requestJson(
    'GET',
    `/api/v1/bookings/${booking1.id}`,
    null,
    karthik.tokens.accessToken
  );
  assert.equal(otherCitizenRes.statusCode, 403);

  // 5-7. Citizen cannot approve, allocate tanker, or mark delivered -> 403
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${booking1.id}/approve`, {}, ananya.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${booking1.id}/assign`, { tankerId: 1 }, ananya.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson(
      'POST',
      `/api/v1/bookings/${booking1.id}/delivery`,
      { deliveredQuantity: 4000, remarks: 'Attempted citizen completion' },
      ananya.tokens.accessToken
    )).statusCode,
    403
  );

  // 36. Invalid status transition: cannot dispatch a PENDING booking -> 400
  const invalidDispatch = await requestJson(
    'POST',
    `/api/v1/bookings/${booking1.id}/dispatch`,
    {},
    indiraHead.tokens.accessToken
  );
  assert.equal(invalidDispatch.statusCode, 400);

  // 13 & 32. Locality Head rejects booking1 -> REJECTED (no tanker reserved)
  const rejectRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking1.id}/reject`,
    { reason: 'Duplicate request for the same household slot.' },
    indiraHead.tokens.accessToken
  );
  assert.equal(rejectRes.statusCode, 200);
  assert.equal(rejectRes.body.data.booking.status, 'REJECTED');
  assert.equal(rejectRes.body.data.booking.allocatedTankerId, null);

  // Cannot approve a REJECTED booking -> 400
  const approveRejected = await requestJson(
    'POST',
    `/api/v1/bookings/${booking1.id}/approve`,
    {},
    indiraHead.tokens.accessToken
  );
  assert.equal(approveRejected.statusCode, 400);

  // 8. Citizen creates a second booking and cancels it while PENDING
  const createRes2 = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 2500,
      deliveryAddress: '45, 12th Main, Indiranagar Zone 4',
      requestedDate: '2026-12-21',
      requestedTime: '11:30',
      reason: 'Backup water requirement.',
    },
    ananya.tokens.accessToken
  );
  assert.equal(createRes2.statusCode, 201);
  const booking2 = createRes2.body.data.booking;
  createdBookingIds.push(booking2.id);

  const cancelRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking2.id}/cancel`,
    { reason: 'Normal municipal water supply resumed early.' },
    ananya.tokens.accessToken
  );
  assert.equal(cancelRes.statusCode, 200);
  assert.equal(cancelRes.body.data.booking.status, 'CANCELLED');

  // 34. Booking history recorded
  const historyRes = await requestJson(
    'GET',
    `/api/v1/bookings/${booking2.id}/history`,
    null,
    ananya.tokens.accessToken
  );
  assert.equal(historyRes.statusCode, 200);
  assert.deepEqual(
    historyRes.body.data.history.map((h) => h.newStatus),
    ['PENDING', 'CANCELLED']
  );

  // 26. Admin views bookings across localities
  const adminList = await requestJson('GET', '/api/v1/bookings', null, admin.tokens.accessToken);
  assert.equal(adminList.statusCode, 200);
  assert.ok(adminList.body.data.bookings.some((b) => b.localityId === indiranagar.id));
});

test('Phase 5 (9-11, 14-22, 27-33, 35): Full allocation, dispatch, delivery, isolation & availability release', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');

  const indiranagar = await prisma.locality.findUnique({ where: { name: 'Indiranagar Zone 4' } });
  const whitefield = await prisma.locality.findUnique({ where: { name: 'Whitefield Sector 2' } });
  const suffix = Date.now();

  // Register dedicated test tankers:
  // 1) Active Indiranagar tanker (5000L)
  const t1Res = await requestJson(
    'POST',
    '/api/v1/tankers',
    {
      tankerName: `AQX-IND-ACT-${suffix}`,
      capacity: 5000,
      tankerType: 'POTABLE',
      localityId: indiranagar.id,
    },
    admin.tokens.accessToken
  );
  assert.equal(t1Res.statusCode, 201);
  const indiraTanker = t1Res.body.data.tanker;
  createdTankerIds.push(indiraTanker.id);

  // 2) Inactive Indiranagar tanker
  const t2Res = await requestJson(
    'POST',
    '/api/v1/tankers',
    {
      tankerName: `AQX-IND-INACT-${suffix}`,
      capacity: 10000,
      tankerType: 'POTABLE',
      localityId: indiranagar.id,
      availabilityStatus: 'INACTIVE',
    },
    admin.tokens.accessToken
  );
  assert.equal(t2Res.statusCode, 201);
  const inactiveTanker = t2Res.body.data.tanker;
  createdTankerIds.push(inactiveTanker.id);

  // 3) Whitefield tanker (another locality)
  const t3Res = await requestJson(
    'POST',
    '/api/v1/tankers',
    {
      tankerName: `AQX-WFD-ACT-${suffix}`,
      capacity: 10000,
      tankerType: 'POTABLE',
      localityId: whitefield.id,
    },
    admin.tokens.accessToken
  );
  assert.equal(t3Res.statusCode, 201);
  const otherLocalityTanker = t3Res.body.data.tanker;
  createdTankerIds.push(otherLocalityTanker.id);

  // Create two Indiranagar bookings: one oversized (8000L) and one valid (4500L)
  const oversizedRes = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 8000,
      deliveryAddress: '100 Feet Road, Indiranagar Zone 4',
      requestedDate: '2026-12-22',
      requestedTime: '08:30',
      reason: 'Community tank refill.',
    },
    ananya.tokens.accessToken
  );
  const oversizedBooking = oversizedRes.body.data.booking;
  createdBookingIds.push(oversizedBooking.id);

  const validBookingRes = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 4500,
      deliveryAddress: '88, 1st Stage, Indiranagar Zone 4',
      latitude: 12.9788,
      longitude: 77.6411,
      requestedDate: '2026-12-22',
      requestedTime: '14:00',
      reason: 'Emergency household potable water supply.',
    },
    ananya.tokens.accessToken
  );
  const booking = validBookingRes.body.data.booking;
  createdBookingIds.push(booking.id);

  // 10 & 11. Locality Head isolation on bookings
  const indiraBookings = await requestJson('GET', '/api/v1/bookings', null, indiraHead.tokens.accessToken);
  assert.equal(indiraBookings.statusCode, 200);
  assert.ok(indiraBookings.body.data.bookings.some((b) => b.id === booking.id));

  const crossLocView = await requestJson(
    'GET',
    `/api/v1/bookings/${booking.id}`,
    null,
    koramangalaHead.tokens.accessToken
  );
  assert.equal(crossLocView.statusCode, 403);

  // 20 & 21. Ground Team cannot approve, reject, or allocate tankers -> 403
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${booking.id}/approve`, {}, indiraTeam.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${booking.id}/reject`, { reason: 'No access' }, indiraTeam.tokens.accessToken)).statusCode,
    403
  );
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${booking.id}/assign`, { tankerId: indiraTanker.id }, indiraTeam.tokens.accessToken)).statusCode,
    403
  );

  // 12. Locality Head approves both bookings
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${oversizedBooking.id}/approve`, {}, indiraHead.tokens.accessToken)).statusCode,
    200
  );
  const approveRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/approve`,
    { note: 'Approved for afternoon slot.' },
    indiraHead.tokens.accessToken
  );
  assert.equal(approveRes.statusCode, 200);
  assert.equal(approveRes.body.data.booking.status, 'APPROVED');

  // 28. Requested quantity (8000L) cannot exceed tanker capacity (5000L) -> 400
  const capErrRes = await requestJson(
    'POST',
    `/api/v1/bookings/${oversizedBooking.id}/assign`,
    { tankerId: indiraTanker.id, groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(capErrRes.statusCode, 400);

  // 15. Cannot allocate tanker from another locality -> 403
  const otherLocTankerRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/assign`,
    { tankerId: otherLocalityTanker.id, groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(otherLocTankerRes.statusCode, 403);

  // 16. Cannot allocate inactive tanker -> 409
  const inactiveTankerRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/assign`,
    { tankerId: inactiveTanker.id, groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(inactiveTankerRes.statusCode, 409);

  // 22. Ground Team from another locality cannot be assigned -> 400
  const wrongTeamRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/assign`,
    { tankerId: indiraTanker.id, groundTeamId: koramangalaTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(wrongTeamRes.statusCode, 400);

  // 14. Locality Head allocates valid tanker and assigns same-locality Ground Team
  const assignRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/assign`,
    {
      tankerId: indiraTanker.id,
      groundTeamId: indiraTeam.user.id,
      note: 'Dispatched with potable tanker.',
    },
    indiraHead.tokens.accessToken
  );
  assert.equal(assignRes.statusCode, 200);
  assert.equal(assignRes.body.data.booking.allocatedTankerId, indiraTanker.id);
  assert.equal(assignRes.body.data.booking.assignedGroundTeamId, indiraTeam.user.id);
  assert.equal(assignRes.body.data.booking.allocatedTanker.availabilityStatus, 'DISPATCHED');

  // 29. Duplicate tanker allocation on same booking prevented -> 409
  const dupAllocRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/assign`,
    { tankerId: indiraTanker.id, groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(dupAllocRes.statusCode, 409);

  // 30. Overlapping active tanker allocation on another booking prevented -> 409
  const thirdBookingRes = await requestJson(
    'POST',
    '/api/v1/bookings',
    {
      tankerType: 'POTABLE',
      quantity: 3000,
      deliveryAddress: '99, 2nd Stage, Indiranagar Zone 4',
      requestedDate: '2026-12-22',
      requestedTime: '15:00',
      reason: 'Afternoon water shortage.',
    },
    ananya.tokens.accessToken
  );
  const thirdBooking = thirdBookingRes.body.data.booking;
  createdBookingIds.push(thirdBooking.id);
  await requestJson('POST', `/api/v1/bookings/${thirdBooking.id}/approve`, {}, indiraHead.tokens.accessToken);

  const overlapRes = await requestJson(
    'POST',
    `/api/v1/bookings/${thirdBooking.id}/assign`,
    { tankerId: indiraTanker.id, groundTeamId: indiraTeam.user.id },
    indiraHead.tokens.accessToken
  );
  assert.equal(overlapRes.statusCode, 409);

  // 17 & 18. Assigned Ground Team views delivery; unrelated Ground Team blocked -> 403
  const teamList = await requestJson('GET', '/api/v1/bookings', null, indiraTeam.tokens.accessToken);
  assert.equal(teamList.statusCode, 200);
  assert.ok(teamList.body.data.bookings.some((b) => b.id === booking.id));

  assert.equal(
    (await requestJson('GET', `/api/v1/bookings/${booking.id}`, null, koramangalaTeam.tokens.accessToken)).statusCode,
    403
  );

  // Dispatch booking -> DISPATCHED
  const dispatchRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/dispatch`,
    { note: 'Left Indiranagar depot.' },
    indiraTeam.tokens.accessToken
  );
  assert.equal(dispatchRes.statusCode, 200);
  assert.equal(dispatchRes.body.data.booking.status, 'DISPATCHED');

  // Unrelated Ground Team cannot confirm delivery -> 403
  const unrelatedDeliveryRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/delivery`,
    { deliveredQuantity: 4500, remarks: 'Unauthorized attempt' },
    koramangalaTeam.tokens.accessToken
  );
  assert.equal(unrelatedDeliveryRes.statusCode, 403);

  // Excessive delivered quantity (> requested quantity) rejected -> 400
  const excessiveDelivery = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/delivery`,
    { deliveredQuantity: 6000, remarks: 'Exceeds requested amount.' },
    indiraTeam.tokens.accessToken
  );
  assert.equal(excessiveDelivery.statusCode, 400);

  // 19 & 33. Assigned Ground Team submits delivery confirmation -> DELIVERED & tanker released!
  const deliveryRes = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/delivery`,
    {
      deliveredQuantity: 4500,
      remarks: 'Delivered full 4500L into rooftop sump; citizen acknowledged.',
    },
    indiraTeam.tokens.accessToken
  );
  assert.equal(deliveryRes.statusCode, 200);
  assert.equal(deliveryRes.body.data.booking.status, 'DELIVERED');
  assert.equal(deliveryRes.body.data.deliveryConfirmation.deliveredQuantity, 4500);

  // Tanker is now AVAILABLE again
  const tankerAfterDelivery = await prisma.tankerResource.findUnique({ where: { id: indiraTanker.id } });
  assert.equal(tankerAfterDelivery.availabilityStatus, 'AVAILABLE');

  // 9. Citizen cannot cancel a delivered booking -> 400
  const cancelDelivered = await requestJson(
    'POST',
    `/api/v1/bookings/${booking.id}/cancel`,
    { reason: 'Trying to cancel delivered booking.' },
    ananya.tokens.accessToken
  );
  assert.equal(cancelDelivered.statusCode, 400);

  // 27 & 31. Admin allocates indiraTanker to thirdBooking, dispatches, then cancels -> tanker released back to AVAILABLE!
  const adminAssignRes = await requestJson(
    'POST',
    `/api/v1/bookings/${thirdBooking.id}/assign`,
    { tankerId: indiraTanker.id, groundTeamId: indiraTeam.user.id },
    admin.tokens.accessToken
  );
  assert.equal(adminAssignRes.statusCode, 200);
  assert.equal(
    (await requestJson('POST', `/api/v1/bookings/${thirdBooking.id}/dispatch`, {}, admin.tokens.accessToken)).statusCode,
    200
  );

  // Citizen cannot cancel a DISPATCHED booking -> 403
  assert.equal(
    (await requestJson(
      'POST',
      `/api/v1/bookings/${thirdBooking.id}/cancel`,
      { reason: 'Citizen cannot cancel after dispatch.' },
      ananya.tokens.accessToken
    )).statusCode,
    403
  );

  // Admin cancels DISPATCHED booking with reason -> CANCELLED & releases tanker
  const adminCancelRes = await requestJson(
    'POST',
    `/api/v1/bookings/${thirdBooking.id}/cancel`,
    { reason: 'Road closure prevented delivery access.' },
    admin.tokens.accessToken
  );
  assert.equal(adminCancelRes.statusCode, 200);
  assert.equal(adminCancelRes.body.data.booking.status, 'CANCELLED');

  const tankerAfterCancel = await prisma.tankerResource.findUnique({ where: { id: indiraTanker.id } });
  assert.equal(tankerAfterCancel.availabilityStatus, 'AVAILABLE');

  // Check availability endpoint returns indiraTanker
  const availCheck = await requestJson(
    'GET',
    `/api/v1/tankers/availability?minCapacity=4000`,
    null,
    ananya.tokens.accessToken
  );
  assert.equal(availCheck.statusCode, 200);
  assert.ok(availCheck.body.data.tankers.some((t) => t.id === indiraTanker.id));
});
