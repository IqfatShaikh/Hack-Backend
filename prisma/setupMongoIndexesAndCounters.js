import { PrismaClient } from '@prisma/client';
import { pathToFileURL } from 'node:url';
import { COUNTER_COLLECTIONS, syncCollectionCounter } from '../src/utils/idGenerator.js';

/**
 * Partial unique indexes required for nullable unique fields where MySQL allowed
 * multiple NULLs, but standard MongoDB unique indexes would reject >1 null value.
 */
export const PARTIAL_UNIQUE_INDEX_DEFS = [
  {
    collection: 'users',
    name: 'uq_users_phone_partial',
    key: { phone: 1 },
    unique: true,
    partialFilterExpression: { phone: { $type: 'string' } },
  },
  {
    collection: 'sensor_readings',
    name: 'uq_sensor_readings_idempotency_partial',
    key: { idempotencyKey: 1 },
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
  {
    collection: 'public_complaints',
    name: 'uq_public_complaints_authority_ref_partial',
    key: { authorityCode: 1, externalReferenceNumber: 1 },
    unique: true,
    partialFilterExpression: { externalReferenceNumber: { $type: 'string' } },
  },
];

/**
 * Applies partial unique indexes safely without dropping or modifying existing documents.
 *
 * @param {import('@prisma/client').PrismaClient} prismaClient
 */
export const ensurePartialUniqueIndexes = async (prismaClient) => {
  const results = [];

  for (const def of PARTIAL_UNIQUE_INDEX_DEFS) {
    // Ensure collection exists (safe no-op if already present; needed for 0-row public_complaints)
    await prismaClient.$runCommandRaw({ create: def.collection }).catch(() => {});

    const res = await prismaClient.$runCommandRaw({
      createIndexes: def.collection,
      indexes: [
        {
          key: def.key,
          name: def.name,
          unique: def.unique,
          partialFilterExpression: def.partialFilterExpression,
        },
      ],
    });

    results.push({
      collection: def.collection,
      indexName: def.name,
      ok: res?.ok === 1,
      note: res?.note || 'created_or_verified',
    });
  }

  return results;
};

/**
 * Initializes and synchronizes all 18 collection sequence counters in MongoDB `counters`.
 *
 * @param {import('@prisma/client').PrismaClient} prismaClient
 */
export const initializeAllCounters = async (prismaClient) => {
  await prismaClient.$runCommandRaw({ create: 'counters' }).catch(() => {});

  const counterStates = [];
  for (const collectionName of Object.values(COUNTER_COLLECTIONS)) {
    const seq = await syncCollectionCounter(prismaClient, collectionName);
    counterStates.push({ collection: collectionName, seq });
  }
  return counterStates;
};

/**
 * Full non-destructive Phase 2 setup for MongoDB partial indexes and atomic counters.
 *
 * @param {string} [databaseUrl]
 */
export const setupMongoIndexesAndCounters = async (databaseUrl) => {
  const prismaClient = databaseUrl
    ? new PrismaClient({ datasources: { db: { url: databaseUrl } } })
    : new PrismaClient();

  await prismaClient.$connect();
  try {
    const indexes = await ensurePartialUniqueIndexes(prismaClient);
    const counters = await initializeAllCounters(prismaClient);
    return { indexes, counters };
  } finally {
    await prismaClient.$disconnect();
  }
};

// Direct CLI execution when invoked explicitly via node
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const targetUrl = process.env.TARGET_MONGO_URL || process.env.DATABASE_URL;
  if (!targetUrl) {
    console.error('Missing TARGET_MONGO_URL or DATABASE_URL');
    process.exit(1);
  }
  setupMongoIndexesAndCounters(targetUrl)
    .then((res) => {
      console.log('Partial unique indexes verified:');
      console.table(res.indexes);
      console.log('Counters synchronized:');
      console.table(res.counters);
    })
    .catch((err) => {
      console.error('Mongo setup error:', err.message);
      process.exit(1);
    });
}
