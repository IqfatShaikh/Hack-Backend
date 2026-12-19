import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { verifyAccessToken } from '../utils/jwt.js';

const AUTH_CACHE_TTL_MS = 10000;
const AUTH_CACHE_MAX_SIZE = 500;
const authUserCache = new Map();
const inFlightUserLookups = new Map();

/**
 * Invalidates cached authenticated user metadata immediately after role/status/profile updates.
 *
 * @param {number} userId
 */
export const invalidateAuthUserCache = (userId) => {
  if (userId === undefined || userId === null) {
    authUserCache.clear();
    return;
  }
  authUserCache.delete(Number(userId));
};

const fetchUserWithRelations = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      localityId: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      locality: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!user) {
    return null;
  }

  let headedLocalities = [];
  if (user.role === ROLES.LOCALITY_HEAD) {
    headedLocalities = await prisma.locality.findMany({
      where: { localityHeadId: user.id },
      select: { id: true, name: true },
    });
  }

  return {
    ...user,
    headedLocalities,
    headedLocalityIds: headedLocalities.map((loc) => loc.id),
  };
};

const getCachedOrFetchUser = async (userId) => {
  if (env.isTest) {
    return fetchUserWithRelations(userId);
  }

  const now = Date.now();
  const cached = authUserCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  if (inFlightUserLookups.has(userId)) {
    return inFlightUserLookups.get(userId);
  }

  const lookupPromise = fetchUserWithRelations(userId)
    .then((resolvedUser) => {
      if (resolvedUser) {
        if (authUserCache.size >= AUTH_CACHE_MAX_SIZE) {
          const oldestKey = authUserCache.keys().next().value;
          authUserCache.delete(oldestKey);
        }
        authUserCache.set(userId, {
          user: resolvedUser,
          expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
        });
      }
      return resolvedUser;
    })
    .finally(() => {
      inFlightUserLookups.delete(userId);
    });

  inFlightUserLookups.set(userId, lookupPromise);
  return lookupPromise;
};

/**
 * Authenticates incoming requests via Bearer JWT access token,
 * verifies active account status in MongoDB, and attaches req.user.
 */
export const authenticate = asyncHandler(async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw ApiError.unauthorized(API_MESSAGES.AUTH_REQUIRED);
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    throw ApiError.unauthorized(API_MESSAGES.AUTH_REQUIRED);
  }

  const decoded = verifyAccessToken(token);
  const userId = Number(decoded.sub);

  if (!Number.isInteger(userId) || userId <= 0) {
    throw ApiError.unauthorized(API_MESSAGES.INVALID_TOKEN);
  }

  const user = await getCachedOrFetchUser(userId);

  if (!user) {
    throw ApiError.unauthorized(API_MESSAGES.INVALID_TOKEN);
  }

  if (!user.isActive) {
    invalidateAuthUserCache(userId);
    throw ApiError.forbidden(API_MESSAGES.ACCOUNT_INACTIVE);
  }

  req.user = user;

  return next();
});
