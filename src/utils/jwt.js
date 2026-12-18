import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from './ApiError.js';

/**
 * Generates a signed short-lived JWT access token.
 *
 * @param {object} user
 * @returns {string}
 */
export const generateAccessToken = (user) => {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      localityId: user.localityId ?? null,
      type: 'access',
    },
    env.jwtAccessSecret,
    {
      expiresIn: env.jwtAccessExpiresIn,
      jwtid: crypto.randomUUID(),
    }
  );
};

/**
 * Generates a signed JWT refresh token with a unique jti claim.
 *
 * @param {object} user
 * @returns {string}
 */
export const generateRefreshToken = (user) => {
  return jwt.sign(
    {
      sub: user.id,
      type: 'refresh',
    },
    env.jwtRefreshSecret,
    {
      expiresIn: env.jwtRefreshExpiresIn,
      jwtid: crypto.randomUUID(),
    }
  );
};

/**
 * Verifies a JWT access token and returns its decoded payload.
 *
 * @param {string} token
 * @returns {object}
 */
export const verifyAccessToken = (token) => {
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret);
    if (!decoded || decoded.type !== 'access' || !decoded.sub) {
      throw ApiError.unauthorized(API_MESSAGES.INVALID_TOKEN);
    }
    return decoded;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error.name === 'TokenExpiredError') {
      throw ApiError.unauthorized(API_MESSAGES.TOKEN_EXPIRED);
    }
    throw ApiError.unauthorized(API_MESSAGES.INVALID_TOKEN);
  }
};

/**
 * Verifies a JWT refresh token and returns its decoded payload.
 *
 * @param {string} token
 * @returns {object}
 */
export const verifyRefreshToken = (token) => {
  try {
    const decoded = jwt.verify(token, env.jwtRefreshSecret);
    if (!decoded || decoded.type !== 'refresh' || !decoded.sub) {
      throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
    }
    return decoded;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw ApiError.unauthorized(API_MESSAGES.REFRESH_TOKEN_INVALID);
  }
};

/**
 * Computes a deterministic SHA-256 hex digest for storing refresh tokens safely.
 *
 * @param {string} token
 * @returns {string}
 */
export const hashToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Extracts the expiration timestamp from a signed JWT as a Date object.
 *
 * @param {string} token
 * @returns {Date}
 */
export const getTokenExpiryDate = (token) => {
  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded === 'string' || !decoded.exp) {
    throw ApiError.internal('Unable to determine token expiration');
  }
  return new Date(decoded.exp * 1000);
};
