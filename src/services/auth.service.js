import { prisma, runTransaction } from '../config/database.js';
import { env } from '../config/env.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import {
  generateAccessToken,
  generateRefreshToken,
  getTokenExpiryDate,
  hashToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { comparePassword, hashPassword } from '../utils/password.js';

const USER_SAFE_SELECT = {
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
  headedLocalities: {
    select: {
      id: true,
      name: true,
    },
  },
};

/**
 * Issues a new JWT access + refresh token pair and persists the hashed refresh token.
 *
 * @param {import('@prisma/client').Prisma.TransactionClient|import('@prisma/client').PrismaClient} db
 * @param {object} user
 * @param {{ userAgent?: string, ipAddress?: string }} metadata
 * @returns {Promise<object>}
 */
const issueTokenPair = async (db, user, metadata = {}) => {
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  const tokenId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.REFRESH_TOKENS);

  await db.refreshToken.create({
    data: {
      id: tokenId,
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      userAgent: metadata.userAgent?.slice(0, 255) || null,
      ipAddress: metadata.ipAddress?.slice(0, 45) || null,
      expiresAt: getTokenExpiryDate(refreshToken),
      revokedAt: null,
    },
  });

  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: env.jwtAccessExpiresIn,
  };
};

/**
 * Registers a public Citizen account. Never permits privileged role selection.
 */
export const registerCitizen = async (payload, metadata) => {
  if (payload.role !== undefined && payload.role !== ROLES.CITIZEN) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_PUBLIC_ROLE);
  }

  if (payload.localityId) {
    const locality = await prisma.locality.findUnique({
      where: { id: payload.localityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.badRequest('Selected locality does not exist');
    }
  }

  const existing = await prisma.user.findFirst({
    where: {
      OR: [
        { email: payload.email },
        ...(payload.phone ? [{ phone: payload.phone }] : []),
      ],
    },
    select: { id: true },
  });

  if (existing) {
    throw ApiError.conflict(API_MESSAGES.EMAIL_OR_PHONE_EXISTS);
  }

  const passwordHash = await hashPassword(payload.password);

  return runTransaction(async (tx) => {
    const userId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.USERS);
    const user = await tx.user.create({
      data: {
        id: userId,
        name: payload.name,
        email: payload.email,
        passwordHash,
        phone: payload.phone ?? null,
        role: ROLES.CITIZEN,
        localityId: payload.localityId ?? null,
        isActive: true,
      },
      select: USER_SAFE_SELECT,
    });

    const tokens = await issueTokenPair(tx, user, metadata);
    return { user, tokens };
  });
};

/**
 * Authenticates an active user across any of the 4 AQUANEX roles.
 */
export const loginUser = async ({ email, password }, metadata) => {
  const userWithSecret = await prisma.user.findUnique({
    where: { email },
    select: {
      ...USER_SAFE_SELECT,
      passwordHash: true,
    },
  });

  if (!userWithSecret) {
    throw ApiError.unauthorized(API_MESSAGES.INVALID_CREDENTIALS);
  }

  const isMatch = await comparePassword(password, userWithSecret.passwordHash);
  if (!isMatch) {
    throw ApiError.unauthorized(API_MESSAGES.INVALID_CREDENTIALS);
  }

  if (!userWithSecret.isActive) {
    throw ApiError.forbidden(API_MESSAGES.ACCOUNT_INACTIVE);
  }

  const { passwordHash: _removed, ...user } = userWithSecret;
  const tokens = await issueTokenPair(prisma, user, metadata);

  return { user, tokens };
};

/**
 * Rotates a valid refresh token and returns a new access + refresh token pair.
 */
export const refreshSession = async (refreshToken, metadata) => {
  const decoded = verifyRefreshToken(refreshToken);
  const tokenHash = hashToken(refreshToken);

  const storedToken = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: USER_SAFE_SELECT,
      },
    },
  });

  if (!storedToken || storedToken.userId !== Number(decoded.sub)) {
    throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
  }

  // Reuse detection: if a previously revoked refresh token is presented, revoke all user sessions
  if (storedToken.revokedAt !== null) {
    await prisma.refreshToken.updateMany({
      where: { userId: storedToken.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
  }

  if (storedToken.expiresAt <= new Date()) {
    throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
  }

  if (!storedToken.user.isActive) {
    throw ApiError.forbidden(API_MESSAGES.ACCOUNT_INACTIVE);
  }

  return runTransaction(async (tx) => {
    const revoked = await tx.refreshToken.updateMany({
      where: { id: storedToken.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    if (revoked.count === 0) {
      // Concurrent refresh detected: revoke all sessions for safety
      await tx.refreshToken.updateMany({
        where: { userId: storedToken.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
    }

    const tokens = await issueTokenPair(tx, storedToken.user, metadata);
    return { user: storedToken.user, tokens };
  });
};

/**
 * Revokes the provided refresh token (or all active refresh tokens for the user).
 */
export const logoutUser = async ({ userId, refreshToken, allDevices }) => {
  const now = new Date();

  if (allDevices) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    });
    return;
  }

  const tokenHash = hashToken(refreshToken);
  const storedToken = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    select: { id: true, userId: true, revokedAt: true },
  });

  if (!storedToken || storedToken.userId !== userId) {
    throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
  }

  if (!storedToken.revokedAt) {
    await prisma.refreshToken.update({
      where: { id: storedToken.id },
      data: { revokedAt: now },
    });
  }
};

/**
 * Returns the authenticated user's profile.
 */
export const getCurrentUserProfile = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: USER_SAFE_SELECT,
  });

  if (!user) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  return user;
};

/**
 * Changes the authenticated user's password and revokes active refresh tokens.
 */
export const changeUserPassword = async ({ userId, currentPassword, newPassword }) => {
  if (currentPassword === newPassword) {
    throw ApiError.badRequest(API_MESSAGES.SAME_PASSWORD_ERROR);
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, passwordHash: true, isActive: true },
  });

  if (!user) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  if (!user.isActive) {
    throw ApiError.forbidden(API_MESSAGES.ACCOUNT_INACTIVE);
  }

  const isCurrentValid = await comparePassword(currentPassword, user.passwordHash);
  if (!isCurrentValid) {
    throw ApiError.unauthorized(API_MESSAGES.CURRENT_PASSWORD_INVALID);
  }

  const newPasswordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash: newPasswordHash },
    });

    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
};
