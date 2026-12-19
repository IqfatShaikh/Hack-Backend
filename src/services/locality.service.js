import { prisma, runTransaction } from '../config/database.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';

const LOCALITY_ADMIN_INCLUDE = {
  localityHead: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
    },
  },
  _count: {
    select: {
      users: true,
      sensorDevices: true,
      tankerResources: true,
    },
  },
};

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

/**
 * Lists localities scoped by caller role.
 * - ADMIN sees all localities (with optional search).
 * - Non-ADMIN roles see only their assigned/headed locality.
 */
export const listLocalities = async ({ requester, filters }) => {
  const where = {};

  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search, mode: 'insensitive' } },
      { description: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  if (requester.role === ROLES.ADMIN) {
    return prisma.locality.findMany({
      where,
      include: LOCALITY_ADMIN_INCLUDE,
      orderBy: { name: 'asc' },
    });
  }

  const permittedIds = getPermittedLocalityIds(requester);
  if (permittedIds.length === 0) {
    return [];
  }

  where.id = { in: permittedIds };

  if (requester.role === ROLES.CITIZEN) {
    return prisma.locality.findMany({
      where,
      select: {
        id: true,
        name: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        localityHead: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  if (requester.role === ROLES.GROUND_TEAM) {
    return prisma.locality.findMany({
      where,
      select: {
        id: true,
        name: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        localityHead: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
        users: {
          where: {
            role: ROLES.GROUND_TEAM,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            role: true,
            localityId: true,
            isActive: true,
          },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  // LOCALITY_HEAD
  return prisma.locality.findMany({
    where,
    include: LOCALITY_ADMIN_INCLUDE,
    orderBy: { name: 'asc' },
  });
};

/**
 * Retrieves a single locality while respecting role-based data minimization.
 */
export const getLocalityById = async ({ requester, localityId }) => {
  const exists = await prisma.locality.findUnique({
    where: { id: localityId },
    select: { id: true },
  });

  if (!exists) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  if (requester.role === ROLES.ADMIN || requester.role === ROLES.LOCALITY_HEAD) {
    return prisma.locality.findUnique({
      where: { id: localityId },
      include: {
        ...LOCALITY_ADMIN_INCLUDE,
        users: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
            localityId: true,
            isActive: true,
            createdAt: true,
          },
          orderBy: { role: 'asc' },
        },
      },
    });
  }

  if (requester.role === ROLES.GROUND_TEAM) {
    return prisma.locality.findUnique({
      where: { id: localityId },
      select: {
        id: true,
        name: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        localityHead: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
        users: {
          where: {
            role: ROLES.GROUND_TEAM,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            role: true,
            localityId: true,
            isActive: true,
          },
          orderBy: { name: 'asc' },
        },
      },
    });
  }

  // CITIZEN: basic locality info only, no other users' private details
  return prisma.locality.findUnique({
    where: { id: localityId },
    select: {
      id: true,
      name: true,
      description: true,
      createdAt: true,
      updatedAt: true,
      localityHead: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });
};

/**
 * Admin-only: creates a new locality, optionally linking an active LOCALITY_HEAD.
 */
export const createLocality = async ({ name, description, localityHeadId }) => {
  const duplicate = await prisma.locality.findUnique({
    where: { name },
    select: { id: true },
  });

  if (duplicate) {
    throw ApiError.conflict(API_MESSAGES.LOCALITY_NAME_EXISTS);
  }

  if (localityHeadId) {
    const headUser = await prisma.user.findUnique({
      where: { id: localityHeadId },
      select: { id: true, role: true, isActive: true },
    });

    if (!headUser) {
      throw ApiError.notFound('Specified locality head user not found');
    }
    if (!headUser.isActive) {
      throw ApiError.badRequest('Cannot assign an inactive user as locality head');
    }
    if (headUser.role !== ROLES.LOCALITY_HEAD) {
      throw ApiError.badRequest('Assigned user must have the LOCALITY_HEAD role');
    }
  }

  return runTransaction(async (tx) => {
    if (localityHeadId) {
      await tx.locality.updateMany({
        where: { localityHeadId },
        data: { localityHeadId: null },
      });
    }

    const localityId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.LOCALITIES);
    const locality = await tx.locality.create({
      data: {
        id: localityId,
        name,
        description: description ?? null,
        localityHeadId: localityHeadId ?? null,
      },
      include: LOCALITY_ADMIN_INCLUDE,
    });

    if (localityHeadId) {
      await tx.user.update({
        where: { id: localityHeadId },
        data: { localityId: locality.id },
      });
    }

    return locality;
  });
};

/**
 * Admin-only: updates locality name or description.
 */
export const updateLocality = async ({ localityId, name, description }) => {
  const existing = await prisma.locality.findUnique({
    where: { id: localityId },
    select: { id: true, name: true },
  });

  if (!existing) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  if (name && name !== existing.name) {
    const duplicate = await prisma.locality.findUnique({
      where: { name },
      select: { id: true },
    });
    if (duplicate) {
      throw ApiError.conflict(API_MESSAGES.LOCALITY_NAME_EXISTS);
    }
  }

  return prisma.locality.update({
    where: { id: localityId },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
    },
    include: LOCALITY_ADMIN_INCLUDE,
  });
};

/**
 * Admin-only: assigns or unassigns a Locality Head to a locality inside a transaction.
 */
export const assignLocalityHead = async ({ localityId, localityHeadId }) => {
  const existingLocality = await prisma.locality.findUnique({
    where: { id: localityId },
    select: { id: true },
  });

  if (!existingLocality) {
    throw ApiError.notFound(API_MESSAGES.LOCALITY_NOT_FOUND);
  }

  if (localityHeadId !== null) {
    const headUser = await prisma.user.findUnique({
      where: { id: localityHeadId },
      select: { id: true, role: true, isActive: true },
    });

    if (!headUser) {
      throw ApiError.notFound('Specified locality head user not found');
    }
    if (!headUser.isActive) {
      throw ApiError.badRequest('Cannot assign an inactive user as locality head');
    }
    if (headUser.role !== ROLES.LOCALITY_HEAD) {
      throw ApiError.badRequest('Assigned user must have the LOCALITY_HEAD role');
    }
  }

  return prisma.$transaction(async (tx) => {
    if (localityHeadId !== null) {
      await tx.locality.updateMany({
        where: {
          localityHeadId,
          id: { not: localityId },
        },
        data: { localityHeadId: null },
      });

      await tx.user.update({
        where: { id: localityHeadId },
        data: { localityId },
      });
    }

    return tx.locality.update({
      where: { id: localityId },
      data: { localityHeadId },
      include: LOCALITY_ADMIN_INCLUDE,
    });
  });
};
