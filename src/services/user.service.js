import { prisma, runTransaction } from '../config/database.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';
import { hashPassword } from '../utils/password.js';
import { invalidateAuthUserCache } from '../middlewares/auth.middleware.js';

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
 * Controlled administrative user creation (ADMIN, LOCALITY_HEAD, GROUND_TEAM, CITIZEN).
 */
export const createUserByAdmin = async (payload) => {
  if (payload.localityId) {
    const locality = await prisma.locality.findUnique({
      where: { id: payload.localityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.badRequest('Specified locality does not exist');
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
        role: payload.role,
        localityId: payload.localityId ?? null,
        isActive: true,
      },
      select: USER_SAFE_SELECT,
    });

    if (payload.role === ROLES.LOCALITY_HEAD && payload.localityId) {
      await tx.locality.update({
        where: { id: payload.localityId },
        data: { localityHeadId: user.id },
      });
    }

    return user;
  });
};

/**
 * Lists users respecting role and locality boundaries.
 */
export const listUsers = async ({ requester, filters }) => {
  const where = {};

  if (filters.role) {
    where.role = filters.role;
  }
  if (filters.isActive !== undefined) {
    where.isActive = filters.isActive;
  }
  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search, mode: 'insensitive' } },
      { email: { contains: filters.search, mode: 'insensitive' } },
      { phone: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = new Set(requester.headedLocalityIds || []);
    if (requester.localityId) {
      permittedIds.add(requester.localityId);
    }

    if (filters.localityId && !permittedIds.has(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }

    where.localityId = filters.localityId
      ? filters.localityId
      : { in: Array.from(permittedIds) };
  } else if (filters.localityId) {
    where.localityId = filters.localityId;
  }

  return prisma.user.findMany({
    where,
    select: USER_SAFE_SELECT,
    orderBy: { createdAt: 'desc' },
  });
};

/**
 * Fetches a single user enforcing locality and self-access rules.
 */
export const getUserById = async ({ requester, targetUserId }) => {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: USER_SAFE_SELECT,
  });

  if (!user) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  if (requester.role === ROLES.ADMIN) {
    return user;
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = new Set(requester.headedLocalityIds || []);
    if (requester.localityId) {
      permittedIds.add(requester.localityId);
    }
    if (!user.localityId || !permittedIds.has(user.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    return user;
  }

  if (requester.id !== targetUserId) {
    throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_ROLE);
  }

  return user;
};

/**
 * Activates or deactivates a user account and revokes tokens when deactivated.
 */
export const updateUserStatus = async ({ adminId, targetUserId, isActive }) => {
  if (adminId === targetUserId && isActive === false) {
    throw ApiError.badRequest('Administrators cannot deactivate their own account');
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  const result = await runTransaction(async (tx) => {
    const updatedUser = await tx.user.update({
      where: { id: targetUserId },
      data: { isActive },
      select: USER_SAFE_SELECT,
    });

    if (!isActive) {
      await tx.refreshToken.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    return updatedUser;
  });

  invalidateAuthUserCache(targetUserId);
  return result;
};

/**
 * Controlled role & locality reassignment by Admin.
 */
export const updateUserRole = async ({ adminId, targetUserId, role, localityId }) => {
  if (adminId === targetUserId && role !== ROLES.ADMIN) {
    throw ApiError.badRequest('Administrators cannot downgrade their own role');
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, role: true, localityId: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  if (localityId) {
    const locality = await prisma.locality.findUnique({
      where: { id: localityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.badRequest('Specified locality does not exist');
    }
  }

  return runTransaction(async (tx) => {
    // Clear locality head assignment if user is no longer head of previous locality
    if (existing.role === ROLES.LOCALITY_HEAD && (role !== ROLES.LOCALITY_HEAD || localityId !== existing.localityId)) {
      await tx.locality.updateMany({
        where: { localityHeadId: targetUserId },
        data: { localityHeadId: null },
      });
    }

    const updatedUser = await tx.user.update({
      where: { id: targetUserId },
      data: {
        role,
        localityId: localityId !== undefined ? localityId : existing.localityId,
      },
      select: USER_SAFE_SELECT,
    });

    if (role === ROLES.LOCALITY_HEAD && updatedUser.localityId) {
      await tx.locality.update({
        where: { id: updatedUser.localityId },
        data: { localityHeadId: updatedUser.id },
      });
    }

    return updatedUser;
  });

  // Ensure updated role/locality is reflected immediately by auth cache
  const updated = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: USER_SAFE_SELECT,
  });
  invalidateAuthUserCache(targetUserId);
  return updated;
};

/**
 * Fetches locality summary and members for locality-scoped access checks.
 */
export const getLocalityMembers = async (localityId) => {
  const locality = await prisma.locality.findUnique({
    where: { id: localityId },
    select: {
      id: true,
      name: true,
      description: true,
      localityHeadId: true,
      users: {
        select: USER_SAFE_SELECT,
        orderBy: { role: 'asc' },
      },
    },
  });

  if (!locality) {
    throw ApiError.notFound('Locality not found');
  }

  return locality;
};

/**
 * Admin-only update of permitted user details (name, phone, locality assignment, or role).
 */
export const updateUserByAdmin = async ({
  adminId,
  targetUserId,
  name,
  phone,
  localityId,
  role,
}) => {
  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, role: true, localityId: true, phone: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  const nextRole = role !== undefined ? role : existing.role;
  const nextLocalityId = localityId !== undefined ? localityId : existing.localityId;

  if (adminId === targetUserId && role !== undefined && role !== ROLES.ADMIN) {
    throw ApiError.badRequest('Administrators cannot downgrade their own role');
  }

  if (
    (nextRole === ROLES.LOCALITY_HEAD || nextRole === ROLES.GROUND_TEAM) &&
    !nextLocalityId
  ) {
    throw ApiError.badRequest(`localityId is required for ${nextRole} accounts`);
  }

  if (localityId) {
    const locality = await prisma.locality.findUnique({
      where: { id: localityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.badRequest('Specified locality does not exist');
    }
  }

  if (phone && phone !== existing.phone) {
    const duplicatePhone = await prisma.user.findFirst({
      where: { phone },
      select: { id: true },
    });
    if (duplicatePhone && duplicatePhone.id !== targetUserId) {
      throw ApiError.conflict(API_MESSAGES.EMAIL_OR_PHONE_EXISTS);
    }
  }

  return runTransaction(async (tx) => {
    if (
      existing.role === ROLES.LOCALITY_HEAD &&
      (nextRole !== ROLES.LOCALITY_HEAD || nextLocalityId !== existing.localityId)
    ) {
      await tx.locality.updateMany({
        where: { localityHeadId: targetUserId },
        data: { localityHeadId: null },
      });
    }

    const updatedUser = await tx.user.update({
      where: { id: targetUserId },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(localityId !== undefined ? { localityId } : {}),
        ...(role !== undefined ? { role } : {}),
      },
      select: USER_SAFE_SELECT,
    });

    if (nextRole === ROLES.LOCALITY_HEAD && updatedUser.localityId) {
      await tx.locality.update({
        where: { id: updatedUser.localityId },
        data: { localityHeadId: updatedUser.id },
      });
    }

    return updatedUser;
  });
};

/**
 * Self-service profile update (name and phone only; role/status/locality are forbidden).
 */
export const updateMyProfile = async ({ userId, name, phone }) => {
  const existing = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, phone: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  if (phone && phone !== existing.phone) {
    const duplicatePhone = await prisma.user.findFirst({
      where: { phone },
      select: { id: true },
    });
    if (duplicatePhone && duplicatePhone.id !== userId) {
      throw ApiError.conflict(API_MESSAGES.EMAIL_OR_PHONE_EXISTS);
    }
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(phone !== undefined ? { phone } : {}),
    },
    select: USER_SAFE_SELECT,
  });
  invalidateAuthUserCache(userId);
  return updated;
};

/**
 * Lists tasks assigned strictly to the authenticated Ground Team member.
 */
export const getGroundTeamTasks = async (groundTeamId) => {
  return prisma.assignment.findMany({
    where: { groundTeamId },
    include: {
      incident: {
        select: {
          id: true,
          category: true,
          priority: true,
          status: true,
          localityId: true,
          address: true,
        },
      },
    },
    orderBy: { assignedAt: 'desc' },
  });
};
