import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { prisma, connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const {
  createVoiceSession,
  mintGeminiLiveEphemeralToken,
  mintOpenAiRealtimeClientSecret,
} = await import('../src/modules/voiceAssistant/voiceSession.service.js');

let server;
let baseUrl;
const createdIncidentIds = [];
const createdBookingIds = [];
const createdConversationIds = [];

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
  assert.equal(res.statusCode, 200);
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
    if (createdConversationIds.length > 0) {
      await prisma.voiceMessage.deleteMany({ where: { conversationId: { in: createdConversationIds } } });
      await prisma.voiceConversation.deleteMany({ where: { id: { in: createdConversationIds } } });
    }
    if (createdIncidentIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          eventType: { in: ['INCIDENT_REPORTED', 'INCIDENT_STATUS_CHANGED', 'ASSIGNMENT_CREATED', 'ASSIGNMENT_UPDATED'] },
          relatedRecordId: { in: createdIncidentIds },
        },
      });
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
      await prisma.statusHistory.deleteMany({
        where: { recordType: 'INCIDENT', recordId: { in: createdIncidentIds } },
      });
      await prisma.incidentMedia.deleteMany({ where: { incidentId: { in: createdIncidentIds } } });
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
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDatabase();
  }
});

test('Voice Assistant (Session, Auth, Realtime Mock & Failure Handling, Hindi/English & Conversation Privacy)', async () => {
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const karthik = await loginAs('citizen.karthik@aquanex.io');

  // 1. Unauthenticated access rejected -> 401
  assert.equal((await requestJson('POST', '/api/v1/voice/sessions', {})).statusCode, 401);

  // 2. Session creation works in English, Hindi, and Hinglish
  const enSess = await requestJson(
    'POST',
    '/api/v1/voice/sessions',
    { language: 'en' },
    ananya.tokens.accessToken
  );
  assert.equal(enSess.statusCode, 201);
  const convId = enSess.body.data.conversation.id;
  createdConversationIds.push(convId);
  assert.ok(['GEMINI_LIVE_WS', 'TEXT_FALLBACK'].includes(enSess.body.data.sessionConfig.mode));
  assert.ok(enSess.body.data.sessionConfig.allowedTools.includes('report_incident'));
  assert.ok(enSess.body.data.sessionConfig.allowedTools.includes('createWaterLeakageReport'));

  const hiSess = await requestJson(
    'POST',
    '/api/v1/voice/sessions',
    { language: 'hi' },
    ananya.tokens.accessToken
  );
  assert.equal(hiSess.statusCode, 201);
  createdConversationIds.push(hiSess.body.data.conversation.id);
  assert.match(hiSess.body.data.conversation.messages[0].transcript, /नमस्ते/);

  const hinglishSess = await requestJson(
    'POST',
    '/api/v1/voice/sessions',
    { language: 'hinglish' },
    ananya.tokens.accessToken
  );
  assert.equal(hinglishSess.statusCode, 201);
  createdConversationIds.push(hinglishSess.body.data.conversation.id);
  assert.match(hinglishSess.body.data.conversation.messages[0].transcript, /AQUANEX AI/);

  // 3. Mocked Gemini Live ephemeral token issuance issues short-lived auth_tokens/* (never GEMINI_API_KEY)
  const mockedGemini = await mintGeminiLiveEphemeralToken({
    user: ananya.user,
    language: 'hinglish',
    apiKey: 'AQ.permanent_gemini_secret_never_expose',
    fetchFn: async (url) => {
      assert.equal(url.includes('v1alpha/auth_tokens'), true);
      return {
        ok: true,
        json: async () => ({
          name: 'auth_tokens/ephemeral_test_12345',
          expireTime: new Date(Date.now() + 600000).toISOString(),
        }),
      };
    },
  });
  assert.equal(mockedGemini.available, true);
  assert.equal(mockedGemini.mode, 'GEMINI_LIVE_WS');
  assert.equal(mockedGemini.ephemeralToken, 'auth_tokens/ephemeral_test_12345');
  assert.notEqual(mockedGemini.ephemeralToken, 'AQ.permanent_gemini_secret_never_expose');

  // Mocked OpenAI Realtime client_secrets issuance (legacy compatibility)
  const mockedSecret = await mintOpenAiRealtimeClientSecret({
    user: ananya.user,
    language: 'en',
    apiKey: 'sk-permanent-secret-do-not-expose',
    fetchFn: async (_url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer sk-permanent-secret-do-not-expose');
      return {
        ok: true,
        json: async () => ({ value: 'ek_ephemeral_webrtc_token_123', expires_at: 1799999999 }),
      };
    },
  });
  assert.equal(mockedSecret.available, true);
  assert.equal(mockedSecret.clientSecret, 'ek_ephemeral_webrtc_token_123');
  assert.notEqual(mockedSecret.clientSecret, 'sk-permanent-secret-do-not-expose');

  // 4. Gemini Live outage handled cleanly when requireRealtime=true -> 503
  await assert.rejects(
    () =>
      createVoiceSession({
        requester: ananya.user,
        language: 'en',
        requireRealtime: true,
        fetchFn: async () => {
          throw new Error('Gemini API network unreachable');
        },
      }),
    (err) => err.statusCode === 503
  );

  // 5. Text fallback conversation turn executes real DB query + cross-user IDOR blocked -> 403
  const msgRes = await requestJson(
    'POST',
    `/api/v1/voice/conversations/${convId}/messages`,
    { sender: 'USER', inputMode: 'TEXT', transcript: 'Show my notifications please' },
    ananya.tokens.accessToken
  );
  assert.equal(msgRes.statusCode, 201);
  assert.ok(msgRes.body.data.assistantMessage.transcript.includes('notifications'));

  assert.equal(
    (await requestJson('GET', `/api/v1/voice/conversations/${convId}`, null, karthik.tokens.accessToken)).statusCode,
    403
  );

  // 6. Ended session rejects further tool execution -> 401
  const endRes = await requestJson(
    'POST',
    `/api/v1/voice/conversations/${hiSess.body.data.conversation.id}/end`,
    {},
    ananya.tokens.accessToken
  );
  assert.equal(endRes.statusCode, 200);
  assert.equal(endRes.body.data.conversation.status, 'ENDED');

  const expiredExec = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      conversationId: hiSess.body.data.conversation.id,
      toolName: 'get_notifications',
      args: {},
    },
    ananya.tokens.accessToken
  );
  assert.equal(expiredExec.statusCode, 401);
});

test('Voice Assistant (Authorized Tool Execution, Confirmation Gate & All 4 Roles)', async () => {
  const admin = await loginAs('admin@aquanex.io');
  const ananya = await loginAs('citizen.ananya@aquanex.io');
  const indiraHead = await loginAs('head.indiranagar@aquanex.io');
  const koramangalaHead = await loginAs('head.koramangala@aquanex.io');
  const indiraTeam = await loginAs('team.indiranagar@aquanex.io');
  const koramangalaTeam = await loginAs('team.koramangala@aquanex.io');

  // 1. Citizen incident reporting: REJECTED without confirmed: true, SUCCEEDS with confirmed: true
  const incPayload = {
    category: 'PIPE_LEAK',
    description: 'Voice-reported major water leakage near park gate.',
    address: '12th Main Park Gate, Indiranagar Zone 4',
    latitude: 12.9781,
    longitude: 77.6409,
    locationSource: 'MANUAL',
  };

  const unconfirmedInc = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { toolName: 'report_incident', args: incPayload, confirmed: false },
    ananya.tokens.accessToken
  );
  assert.equal(unconfirmedInc.statusCode, 400);
  assert.equal(unconfirmedInc.body.errors.confirmationRequired, true);

  const confirmedInc = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { toolName: 'report_incident', args: incPayload, confirmed: true },
    ananya.tokens.accessToken
  );
  assert.equal(confirmedInc.statusCode, 200);
  const incId = confirmedInc.body.data.result.id;
  createdIncidentIds.push(incId);

  // Citizen tracks incident status
  const trackRes = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { toolName: 'get_incident_status', args: { incidentId: incId } },
    ananya.tokens.accessToken
  );
  assert.equal(trackRes.statusCode, 200);
  assert.equal(trackRes.body.data.result.id, incId);

  // Citizen blocked from privileged tools (assign_incident_team, get_active_sensor_alerts) -> 403
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/voice/tools/execute',
        { toolName: 'get_active_sensor_alerts', args: {} },
        ananya.tokens.accessToken
      )
    ).statusCode,
    403
  );

  // 2. Citizen tanker booking + cancel with confirmation gate
  const bkArgs = {
    tankerType: 'POTABLE',
    quantity: 3000,
    deliveryAddress: '45 Indiranagar Zone 4',
    requestedDate: '2026-12-28',
    requestedTime: '10:00',
    reason: 'Voice assistant booking check.',
  };
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/voice/tools/execute',
        { toolName: 'create_tanker_booking', args: bkArgs, confirmed: false },
        ananya.tokens.accessToken
      )
    ).statusCode,
    400
  );
  const bkCreated = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { toolName: 'create_tanker_booking', args: bkArgs, confirmed: true },
    ananya.tokens.accessToken
  );
  assert.equal(bkCreated.statusCode, 200);
  const bookingId = bkCreated.body.data.result.id;
  createdBookingIds.push(bookingId);

  const bkCancel = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      toolName: 'cancel_booking',
      args: { bookingId, reason: 'Supply restored via voice update.' },
      confirmed: true,
    },
    ananya.tokens.accessToken
  );
  assert.equal(bkCancel.statusCode, 200);
  assert.equal(bkCancel.body.data.result.status, 'CANCELLED');

  // 3. Locality Head assigns Ground Team (Koramangala Head blocked 403; Indiranagar Head succeeds)
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/voice/tools/execute',
        {
          toolName: 'assign_incident_team',
          args: { incidentId: incId, groundTeamId: indiraTeam.user.id },
          confirmed: true,
        },
        koramangalaHead.tokens.accessToken
      )
    ).statusCode,
    403
  );

  const assignRes = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      toolName: 'assign_incident_team',
      args: { incidentId: incId, groundTeamId: indiraTeam.user.id, priority: 'HIGH' },
      confirmed: true,
    },
    indiraHead.tokens.accessToken
  );
  assert.equal(assignRes.statusCode, 200);
  const assignmentId = assignRes.body.data.result.id;

  // 4. Ground Team updates task & submits inspection; unrelated Ground Team blocked -> 403
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/voice/tools/execute',
        {
          toolName: 'update_task_status',
          args: { assignmentId, taskStatus: 'ACCEPTED' },
          confirmed: true,
        },
        koramangalaTeam.tokens.accessToken
      )
    ).statusCode,
    403
  );

  const teamAccept = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      toolName: 'update_task_status',
      args: { assignmentId, taskStatus: 'ACCEPTED', note: 'Accepted via voice assistant.' },
      confirmed: true,
    },
    indiraTeam.tokens.accessToken
  );
  assert.equal(teamAccept.statusCode, 200);
  assert.equal(teamAccept.body.data.result.taskStatus, 'ACCEPTED');

  const teamInspect = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    {
      toolName: 'submit_inspection',
      args: {
        assignmentId,
        inspectionNotes: 'Valve gasket replaced on site.',
        repairSummary: 'Leak sealed cleanly.',
        markCompleted: true,
      },
      confirmed: true,
    },
    indiraTeam.tokens.accessToken
  );
  assert.equal(teamInspect.statusCode, 200);
  assert.equal(teamInspect.body.data.result.taskStatus, 'COMPLETED');

  // 5. Admin dashboard & unified Gemini tool execution + invalid tool / args rejected
  const adminDash = await requestJson(
    'POST',
    '/api/v1/voice/tools/execute',
    { toolName: 'getWaterDashboardSummary', args: {} },
    admin.tokens.accessToken
  );
  assert.equal(adminDash.statusCode, 200);
  assert.ok(adminDash.body.data.result.summary);

  for (const [toolName, args] of [
    ['getWaterQualityReadings', {}],
    ['getWaterLevelReadings', {}],
    ['getAvailableTankers', {}],
    ['getMyNotifications', { limit: 3 }],
    ['getIncidentDetails', { incidentId: incId }],
    ['getNearbyWaterIncidents', { latitude: 12.9781, longitude: 77.6409, radiusKm: 5 }],
  ]) {
    const r = await requestJson(
      'POST',
      '/api/v1/voice/tools/execute',
      { toolName, args },
      ananya.tokens.accessToken
    );
    assert.equal(r.statusCode, 200, `${toolName} should succeed for CITIZEN`);
  }

  // Ground Team blocked from creating a tanker booking -> 403
  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/voice/tools/execute',
        { toolName: 'createTankerBooking', args: bkArgs, confirmed: true },
        indiraTeam.tokens.accessToken
      )
    ).statusCode,
    403
  );

  assert.equal(
    (
      await requestJson(
        'POST',
        '/api/v1/voice/tools/execute',
        { toolName: 'nonexistent_tool', args: {} },
        admin.tokens.accessToken
      )
    ).statusCode,
    400
  );
});
