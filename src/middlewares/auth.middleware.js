import { prisma } from '../config/database.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { verifyAccessToken } from '../utils/jwt.js';

/**
 * Authenticates incoming requests via Bearer JWT access token,
 * verifies active account status in MySQL, and attaches req.user.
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
      headedLocalities: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!user) {
    throw ApiError.unauthorized(API_MESSAGES.INVALID_TOKEN);
  }

  if (!user.isActive) {
    throw ApiError.forbidden(API_MESSAGES.ACCOUNT_INACTIVE);
  }

  req.user = {
    ...user,
    headedLocalityIds: user.headedLocalities.map((loc) => loc.id),
  };

  return next();
});
