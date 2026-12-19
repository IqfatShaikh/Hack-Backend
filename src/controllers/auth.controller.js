import { env } from '../config/env.js';
import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  changeUserPassword,
  getCurrentUserProfile,
  loginUser,
  logoutUser,
  refreshSession,
  registerCitizen,
} from '../services/auth.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const REFRESH_COOKIE_NAME = 'aquanex_refresh_token';

const isCrossSiteHttps = env.isProduction || process.env.RENDER === 'true';

const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: isCrossSiteHttps ? 'none' : 'lax',
  secure: isCrossSiteHttps,
  path: `${env.apiPrefix}/auth`,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

const setRefreshCookie = (res, refreshToken) => {
  if (refreshToken) {
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, REFRESH_COOKIE_OPTIONS);
  }
};

const clearRefreshCookie = (res) => {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: REFRESH_COOKIE_OPTIONS.httpOnly,
    sameSite: REFRESH_COOKIE_OPTIONS.sameSite,
    secure: REFRESH_COOKIE_OPTIONS.secure,
    path: REFRESH_COOKIE_OPTIONS.path,
  });
};

const getRequestMetadata = (req) => ({
  userAgent: req.get('user-agent') || '',
  ipAddress: req.ip || req.socket?.remoteAddress || '',
});

/**
 * POST /api/v1/auth/register
 * Public citizen registration endpoint.
 */
export const register = asyncHandler(async (req, res) => {
  const result = await registerCitizen(req.body, getRequestMetadata(req));
  setRefreshCookie(res, result?.tokens?.refreshToken);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.REGISTER_SUCCESS,
    data: result,
  });
});

/**
 * POST /api/v1/auth/login
 * Authenticates a user and returns JWT access & refresh tokens.
 */
export const login = asyncHandler(async (req, res) => {
  const result = await loginUser(req.body, getRequestMetadata(req));
  setRefreshCookie(res, result?.tokens?.refreshToken);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LOGIN_SUCCESS,
    data: result,
  });
});

/**
 * POST /api/v1/auth/refresh
 * Rotates a refresh token and issues a new token pair.
 */
export const refresh = asyncHandler(async (req, res) => {
  try {
    const result = await refreshSession(req.body.refreshToken, getRequestMetadata(req));
    setRefreshCookie(res, result?.tokens?.refreshToken);
    return sendSuccess(res, {
      statusCode: HTTP_STATUS.OK,
      message: API_MESSAGES.REFRESH_SUCCESS,
      data: result,
    });
  } catch (error) {
    clearRefreshCookie(res);
    throw error;
  }
});

/**
 * POST /api/v1/auth/logout
 * Revokes the caller's refresh token(s).
 */
export const logout = asyncHandler(async (req, res) => {
  await logoutUser({
    userId: req.user.id,
    refreshToken: req.body.refreshToken,
    allDevices: req.body.allDevices,
  });
  clearRefreshCookie(res);

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.LOGOUT_SUCCESS,
  });
});

/**
 * GET /api/v1/auth/me
 * Returns the authenticated user's profile.
 */
export const getMe = asyncHandler(async (req, res) => {
  const user = await getCurrentUserProfile(req.user.id);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.PROFILE_FETCHED,
    data: { user },
  });
});

/**
 * PATCH /api/v1/auth/change-password
 * Updates the current user's password and revokes active refresh tokens.
 */
export const changePassword = asyncHandler(async (req, res) => {
  await changeUserPassword({
    userId: req.user.id,
    currentPassword: req.body.currentPassword,
    newPassword: req.body.newPassword,
  });
  clearRefreshCookie(res);

  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.PASSWORD_CHANGED,
  });
});
