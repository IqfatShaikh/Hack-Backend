/**
 * Atomic sequential integer ID generator backed by the MongoDB `counters` collection.
 * Preserves MySQL-style integer primary keys (`Int @id @map("_id")`) across all
 * 18 collections without converting existing IDs or breaking API contracts.
 */

export const COUNTER_COLLECTIONS = Object.freeze({
  LOCALITIES: 'localities',
  USERS: 'users',
  INCIDENTS: 'incidents',
  INCIDENT_MEDIA: 'incident_media',
  SENSOR_DEVICES: 'sensor_devices',
  SENSOR_READINGS: 'sensor_readings',
  SENSOR_THRESHOLDS: 'sensor_thresholds',
  SENSOR_ALERTS: 'sensor_alerts',
  ASSIGNMENTS: 'assignments',
  TANKER_RESOURCES: 'tanker_resources',
  TANKER_BOOKINGS: 'tanker_bookings',
  NOTIFICATIONS: 'notifications',
  STATUS_HISTORY: 'status_history',
  REFRESH_TOKENS: 'refresh_tokens',
  AI_RISK_ANALYSES: 'ai_risk_analyses',
  PUBLIC_COMPLAINTS: 'public_complaints',
  VOICE_CONVERSATIONS: 'voice_conversations',
  VOICE_MESSAGES: 'voice_messages',
});

/**
 * Ensures a counter document exists and is never behind the current collection max(_id).
 * Safe to invoke repeatedly; uses max(_id) + $max / upsert semantics.
 *
 * @param {import('@prisma/client').PrismaClient} prismaClient
 * @param {string} collectionName
 * @returns {Promise<number>}
 */
export const syncCollectionCounter = async (prismaClient, collectionName) => {
  if (!collectionName || typeof collectionName !== 'string') {
    throw new Error('syncCollectionCounter requires a valid collection name');
  }

  const maxRes = await prismaClient.$runCommandRaw({
    aggregate: collectionName,
    pipeline: [{ $group: { _id: null, maxId: { $max: '$_id' } } }],
    cursor: {},
  });

  const maxId = Number(maxRes?.cursor?.firstBatch?.[0]?.maxId || 0);

  const res = await prismaClient.$runCommandRaw({
    findAndModify: 'counters',
    query: { _id: collectionName },
    update: { $max: { seq: maxId } },
    upsert: true,
    new: true,
  });

  return Number(res?.value?.seq ?? maxId);
};

/**
 * Atomically allocates `count` sequential integer IDs for a collection and returns
 * the starting ID (inclusive) of the allocated contiguous block [startId .. startId + count - 1].
 *
 * Runs against root Prisma client (non-transactional) so concurrent transactions
 * never suffer MongoDB write conflicts on counter documents.
 *
 * @param {import('@prisma/client').PrismaClient} rootPrismaClient
 * @param {string} collectionName
 * @param {number} [count=1]
 * @returns {Promise<number[]>}
 */
export const allocateSequenceIds = async (rootPrismaClient, collectionName, count = 1) => {
  const safeCount = Number.isInteger(count) && count > 0 ? count : 1;

  const res = await rootPrismaClient.$runCommandRaw({
    findAndModify: 'counters',
    query: { _id: collectionName },
    update: { $inc: { seq: safeCount } },
    upsert: true,
    new: true,
  });

  const endSeq = Number(res?.value?.seq);
  if (!Number.isInteger(endSeq) || endSeq < safeCount) {
    throw new Error(`Failed to allocate atomic sequence IDs for collection "${collectionName}"`);
  }

  const startSeq = endSeq - safeCount + 1;
  const ids = [];
  for (let i = 0; i < safeCount; i += 1) {
    ids.push(startSeq + i);
  }
  return ids;
};

/**
 * Atomically allocates a single next sequential integer ID for a collection.
 *
 * @param {import('@prisma/client').PrismaClient} rootPrismaClient
 * @param {string} collectionName
 * @returns {Promise<number>}
 */
export const getNextSequenceId = async (rootPrismaClient, collectionName) => {
  const [id] = await allocateSequenceIds(rootPrismaClient, collectionName, 1);
  return id;
};
