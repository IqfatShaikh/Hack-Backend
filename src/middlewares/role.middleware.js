import { prisma } from '../config/database.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * Restricts route access to users holding one of the specified roles.
 *
 * @param {...string} allowedRoles
 * @returns {Function}
 */
export const authorizeRoles = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized(API_MESSAGES.AUTH_REQUIRED));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE));
    }

    return next();
  };
};

/**
 * Allows access if the caller is accessing their own user resource
 * OR holds one of the privileged roles.
 *
 * @param {...string} allowedRoles
 * @returns {Function}
 */
export const authorizeSelfOrRoles = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized(API_MESSAGES.AUTH_REQUIRED));
    }

    const targetUserId = Number(req.params.id);
    if (req.user.id === targetUserId || allowedRoles.includes(req.user.role)) {
      return next();
    }

    return next(ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE));
  };
};

/**
 * Enforces locality-level isolation.
 * - ADMIN can access all localities.
 * - LOCALITY_HEAD can access only their assigned or headed locality.
 * - GROUND_TEAM and CITIZEN can access only their assigned locality.
 *
 * @param {Function} [resolveLocalityId] - Optional extractor (req) => number|null
 * @returns {Function}
 */
export const authorizeLocalityScope = (
  resolveLocalityId = (req) =>
    req.params.localityId ?? req.query.localityId ?? req.body?.localityId
) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized(API_MESSAGES.AUTH_REQUIRED));
    }

    if (req.user.role === ROLES.ADMIN) {
      return next();
    }

    const rawTarget = resolveLocalityId(req);
    if (rawTarget === undefined || rawTarget === null || rawTarget === '') {
      if (req.user.role === ROLES.LOCALITY_HEAD && req.user.localityId) {
        return next();
      }
      return next(ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY));
    }

    const targetLocalityId = Number(rawTarget);
    if (!Number.isInteger(targetLocalityId) || targetLocalityId <= 0) {
      return next(ApiError.badRequest('Invalid localityId'));
    }

    if (req.user.role === ROLES.LOCALITY_HEAD) {
      const permittedIds = new Set(req.user.headedLocalityIds || []);
      if (req.user.localityId) {
        permittedIds.add(req.user.localityId);
      }

      if (!permittedIds.has(targetLocalityId)) {
        return next(ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY));
      }
      return next();
    }

    if (req.user.localityId !== targetLocalityId) {
      return next(ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY));
    }

    return next();
  };
};

/**
 * Enforces task-level authorization for assignment resources.
 * - ADMIN can access any task.
 * - LOCALITY_HEAD can access tasks within their locality.
 * - GROUND_TEAM can access only tasks assigned directly to them.
 * - CITIZEN cannot access field assignment tasks.
 */
export const authorizeTaskAccess = asyncHandler(async (req, res, next) => {
  if (!req.user) {
    throw ApiError.unauthorized(API_MESSAGES.AUTH_REQUIRED);
  }

  const assignmentId = Number(req.params.assignmentId ?? req.params.id);
  if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
    throw ApiError.badRequest('Invalid assignmentId');
  }

  const assignment = await prisma.assignment.findUnique({
    where: { id: assignmentId },
    include: {
      incident: {
        select: {
          id: true,
          localityId: true,
          category: true,
          priority: true,
          status: true,
        },
      },
      groundTeam: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });

  if (!assignment) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  if (req.user.role === ROLES.ADMIN) {
    req.assignment = assignment;
    return next();
  }

  if (req.user.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = new Set(req.user.headedLocalityIds || []);
    if (req.user.localityId) {
      permittedIds.add(req.user.localityId);
    }

    if (!permittedIds.has(assignment.incident.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }

    req.assignment = assignment;
    return next();
  }

  if (req.user.role === ROLES.GROUND_TEAM) {
    if (assignment.groundTeamId !== req.user.id) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_TASK);
    }

    req.assignment = assignment;
    return next();
  }

  throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE);
});

/**
 * Explicitly rejects self-service profile requests attempting to change role,
 * account activation status, or locality assignment.
 */
export const preventSelfPrivilegeChange = (req, res, next) => {
  if (
    req.body &&
    ('role' in req.body || 'isActive' in req.body || 'localityId' in req.body)
  ) {
    return next(ApiError.forbidden(API_MESSAGES.FORBIDDEN_SELF_PRIVILEGE_CHANGE));
  }
  return next();
};
