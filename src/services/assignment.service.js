import { prisma } from '../config/database.js';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ASSIGNMENT_STATUS,
  ASSIGNMENT_STATUS_TRANSITIONS,
  INCIDENT_STATUS,
  TERMINAL_INCIDENT_STATUSES,
} from '../constants/incidents.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { createNotification } from './notification.service.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const ASSIGNMENT_DETAIL_INCLUDE = {
  incident: {
    select: {
      id: true,
      reporterId: true,
      localityId: true,
      category: true,
      description: true,
      latitude: true,
      longitude: true,
      address: true,
      locationSource: true,
      priority: true,
      status: true,
      locality: {
        select: {
          id: true,
          name: true,
          localityHeadId: true,
        },
      },
    },
  },
  groundTeam: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      localityId: true,
    },
  },
  assigner: {
    select: {
      id: true,
      name: true,
      role: true,
    },
  },
};

/**
 * Assigns an active Ground Team member from the same locality to an incident.
 * Prevents duplicate active assignments inside a transaction.
 */
export const assignGroundTeamToIncident = async ({
  requester,
  incidentId,
  groundTeamId,
  priority,
  note,
}) => {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: {
      id: true,
      localityId: true,
      status: true,
      priority: true,
      address: true,
    },
  });

  if (!incident) {
    throw ApiError.notFound(API_MESSAGES.INCIDENT_NOT_FOUND);
  }

  if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (!permittedIds.includes(incident.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
  }

  if (TERMINAL_INCIDENT_STATUSES.includes(incident.status)) {
    throw ApiError.badRequest(
      `Cannot assign a ground team to an incident in ${incident.status} status`
    );
  }

  const groundTeamUser = await prisma.user.findUnique({
    where: { id: groundTeamId },
    select: {
      id: true,
      name: true,
      role: true,
      localityId: true,
      isActive: true,
    },
  });

  if (!groundTeamUser) {
    throw ApiError.notFound('Target ground team member not found');
  }
  if (!groundTeamUser.isActive) {
    throw ApiError.badRequest('Cannot assign an inactive ground team member');
  }
  if (groundTeamUser.role !== ROLES.GROUND_TEAM) {
    throw ApiError.badRequest('Assigned user must hold the GROUND_TEAM role');
  }
  if (groundTeamUser.localityId !== incident.localityId) {
    throw ApiError.badRequest(
      'Ground team member must belong to the same locality as the incident'
    );
  }

  return prisma.$transaction(async (tx) => {
    const lockedIncidents = await tx.$queryRaw`
      SELECT id, status, priority
      FROM incidents
      WHERE id = ${incidentId}
      FOR UPDATE
    `;
    const lockedIncident = lockedIncidents[0];
    if (!lockedIncident) {
      throw ApiError.notFound(API_MESSAGES.INCIDENT_NOT_FOUND);
    }
    if (TERMINAL_INCIDENT_STATUSES.includes(lockedIncident.status)) {
      throw ApiError.badRequest(
        `Cannot assign a ground team to an incident in ${lockedIncident.status} status`
      );
    }

    const activeAssignment = await tx.assignment.findFirst({
      where: {
        incidentId,
        taskStatus: { in: ACTIVE_ASSIGNMENT_STATUSES },
      },
      select: { id: true },
    });

    if (activeAssignment) {
      throw ApiError.conflict(API_MESSAGES.DUPLICATE_ASSIGNMENT);
    }

    const assignment = await tx.assignment.create({
      data: {
        incidentId,
        groundTeamId,
        assignedBy: requester.id,
        taskStatus: ASSIGNMENT_STATUS.ASSIGNED,
      },
      include: ASSIGNMENT_DETAIL_INCLUDE,
    });

    if (
      lockedIncident.status !== INCIDENT_STATUS.ASSIGNED ||
      (priority && priority !== lockedIncident.priority)
    ) {
      await tx.incident.update({
        where: { id: incidentId },
        data: {
          status: INCIDENT_STATUS.ASSIGNED,
          ...(priority ? { priority } : {}),
        },
      });
    }

    if (lockedIncident.status !== INCIDENT_STATUS.ASSIGNED) {
      await tx.statusHistory.create({
        data: {
          recordType: 'INCIDENT',
          recordId: incidentId,
          oldStatus: lockedIncident.status,
          newStatus: INCIDENT_STATUS.ASSIGNED,
          changedBy: requester.id,
          note: note || `Assigned to ground team member ${groundTeamUser.name}.`,
        },
      });
    }

    await tx.statusHistory.create({
      data: {
        recordType: 'ASSIGNMENT',
        recordId: assignment.id,
        oldStatus: null,
        newStatus: ASSIGNMENT_STATUS.ASSIGNED,
        changedBy: requester.id,
        note: note || `Task assigned to ${groundTeamUser.name}.`,
      },
    });

    await createNotification(
      {
        recipientId: groundTeamId,
        title: `New Field Assignment (#${incidentId})`,
        message: `You have been assigned to Incident #${incidentId} at ${incident.address}.`,
        eventType: 'ASSIGNMENT_CREATED',
        relatedRecordId: assignment.id,
      },
      tx
    );

    return assignment;
  });
};

/**
 * Lists assignments scoped by role.
 */
export const listAssignments = async ({ requester, filters }) => {
  const where = {};

  if (filters.taskStatus) {
    where.taskStatus = filters.taskStatus;
  }
  if (filters.incidentId) {
    where.incidentId = filters.incidentId;
  }

  if (requester.role === ROLES.GROUND_TEAM) {
    if (filters.groundTeamId && filters.groundTeamId !== requester.id) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_TASK);
    }
    where.groundTeamId = requester.id;
  } else if (requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (filters.localityId && !permittedIds.includes(filters.localityId)) {
      throw ApiError.forbidden(API_MESSAGES.FORBIDDEN_LOCALITY);
    }
    where.incident = {
      localityId: filters.localityId ? filters.localityId : { in: permittedIds },
    };
    if (filters.groundTeamId) {
      where.groundTeamId = filters.groundTeamId;
    }
  } else {
    // ADMIN
    if (filters.groundTeamId) {
      where.groundTeamId = filters.groundTeamId;
    }
    if (filters.localityId) {
      where.incident = { localityId: filters.localityId };
    }
  }

  return prisma.assignment.findMany({
    where,
    include: ASSIGNMENT_DETAIL_INCLUDE,
    orderBy: { assignedAt: 'desc' },
  });
};

/**
 * Fetches full assignment details (ownership verified by authorizeTaskAccess).
 */
export const getAssignmentDetails = async (assignmentId) => {
  const assignment = await prisma.assignment.findUnique({
    where: { id: assignmentId },
    include: {
      ...ASSIGNMENT_DETAIL_INCLUDE,
      incident: {
        select: {
          ...ASSIGNMENT_DETAIL_INCLUDE.incident.select,
          media: {
            select: {
              id: true,
              mediaUrl: true,
              mediaType: true,
              evidenceStage: true,
              createdAt: true,
            },
          },
        },
      },
    },
  });

  if (!assignment) {
    throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
  }

  return assignment;
};

/**
 * Updates assignment task status with controlled transitions and incident status sync.
 */
export const updateAssignmentStatus = async ({
  requester,
  assignment,
  nextStatus,
  note,
}) => {
  if (
    requester.role === ROLES.GROUND_TEAM &&
    nextStatus === ASSIGNMENT_STATUS.CANCELLED
  ) {
    throw ApiError.forbidden('Only Locality Head or Admin can cancel an assignment');
  }

  const allowedNext = ASSIGNMENT_STATUS_TRANSITIONS[assignment.taskStatus] || [];
  if (!allowedNext.includes(nextStatus)) {
    throw ApiError.badRequest(
      `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${assignment.taskStatus} -> ${nextStatus}`
    );
  }

  const fullIncident = await prisma.incident.findUnique({
    where: { id: assignment.incidentId },
    include: {
      locality: { select: { localityHeadId: true } },
    },
  });

  return prisma.$transaction(async (tx) => {
    const lockedAssignments = await tx.$queryRaw`
      SELECT id, task_status AS taskStatus
      FROM assignments
      WHERE id = ${assignment.id}
      FOR UPDATE
    `;
    const lockedAssignment = lockedAssignments[0];
    if (!lockedAssignment) {
      throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
    }
    const lockedAllowedNext = ASSIGNMENT_STATUS_TRANSITIONS[lockedAssignment.taskStatus] || [];
    if (!lockedAllowedNext.includes(nextStatus)) {
      throw ApiError.conflict(
        `${API_MESSAGES.INVALID_STATUS_TRANSITION}: ${lockedAssignment.taskStatus} -> ${nextStatus}`
      );
    }

    const lockedIncidents = await tx.$queryRaw`
      SELECT id, status
      FROM incidents
      WHERE id = ${assignment.incidentId}
      FOR UPDATE
    `;
    const lockedIncidentStatus = lockedIncidents[0]?.status || fullIncident.status;

    const updatedAssignment = await tx.assignment.update({
      where: { id: assignment.id },
      data: {
        taskStatus: nextStatus,
        ...(nextStatus === ASSIGNMENT_STATUS.COMPLETED
          ? { completedAt: new Date() }
          : {}),
      },
      include: ASSIGNMENT_DETAIL_INCLUDE,
    });

    await tx.statusHistory.create({
      data: {
        recordType: 'ASSIGNMENT',
        recordId: assignment.id,
        oldStatus: lockedAssignment.taskStatus,
        newStatus: nextStatus,
        changedBy: requester.id,
        note: note ?? null,
      },
    });

    // Synchronize incident workflow status safely
    let targetIncidentStatus = null;
    if (
      [
        ASSIGNMENT_STATUS.ACCEPTED,
        ASSIGNMENT_STATUS.EN_ROUTE,
        ASSIGNMENT_STATUS.ON_SITE,
      ].includes(nextStatus) &&
      lockedIncidentStatus === INCIDENT_STATUS.ASSIGNED
    ) {
      targetIncidentStatus = INCIDENT_STATUS.IN_PROGRESS;
    } else if (
      nextStatus === ASSIGNMENT_STATUS.COMPLETED &&
      [INCIDENT_STATUS.ASSIGNED, INCIDENT_STATUS.IN_PROGRESS].includes(
        lockedIncidentStatus
      )
    ) {
      targetIncidentStatus = INCIDENT_STATUS.AWAITING_VERIFICATION;
    } else if (
      nextStatus === ASSIGNMENT_STATUS.CANCELLED &&
      [INCIDENT_STATUS.ASSIGNED, INCIDENT_STATUS.IN_PROGRESS].includes(
        lockedIncidentStatus
      )
    ) {
      targetIncidentStatus = INCIDENT_STATUS.UNDER_REVIEW;
    }

    if (targetIncidentStatus && targetIncidentStatus !== lockedIncidentStatus) {
      await tx.incident.update({
        where: { id: fullIncident.id },
        data: { status: targetIncidentStatus },
      });

      await tx.statusHistory.create({
        data: {
          recordType: 'INCIDENT',
          recordId: fullIncident.id,
          oldStatus: lockedIncidentStatus,
          newStatus: targetIncidentStatus,
          changedBy: requester.id,
          note: note || `Updated via assignment #${assignment.id} (${nextStatus}).`,
        },
      });

      if (
        targetIncidentStatus === INCIDENT_STATUS.AWAITING_VERIFICATION &&
        fullIncident.locality?.localityHeadId
      ) {
        await createNotification(
          {
            recipientId: fullIncident.locality.localityHeadId,
            title: `Incident #${fullIncident.id} Awaiting Verification`,
            message: `Ground team completed task #${assignment.id}. Please inspect and verify resolution.`,
            eventType: 'ASSIGNMENT_UPDATED',
            relatedRecordId: fullIncident.id,
          },
          tx
        );
      }
    }

    return updatedAssignment;
  });
};

/**
 * Records field inspection notes & repair summary for an assignment.
 */
export const submitAssignmentInspection = async ({
  requester,
  assignment,
  inspectionNotes,
  repairSummary,
  markCompleted,
}) => {
  if (
    [ASSIGNMENT_STATUS.COMPLETED, ASSIGNMENT_STATUS.CANCELLED].includes(
      assignment.taskStatus
    )
  ) {
    throw ApiError.badRequest(
      `Cannot submit inspection for a ${assignment.taskStatus} assignment`
    );
  }

  const fullIncident = await prisma.incident.findUnique({
    where: { id: assignment.incidentId },
    include: {
      locality: { select: { localityHeadId: true } },
    },
  });

  return prisma.$transaction(async (tx) => {
    const lockedAssignments = await tx.$queryRaw`
      SELECT id, task_status AS taskStatus
      FROM assignments
      WHERE id = ${assignment.id}
      FOR UPDATE
    `;
    const lockedAssignment = lockedAssignments[0];
    if (!lockedAssignment) {
      throw ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
    }
    if (
      [ASSIGNMENT_STATUS.COMPLETED, ASSIGNMENT_STATUS.CANCELLED].includes(
        lockedAssignment.taskStatus
      )
    ) {
      throw ApiError.conflict(
        `Cannot submit inspection for a ${lockedAssignment.taskStatus} assignment`
      );
    }

    const lockedIncidents = await tx.$queryRaw`
      SELECT id, status
      FROM incidents
      WHERE id = ${assignment.incidentId}
      FOR UPDATE
    `;
    const lockedIncidentStatus = lockedIncidents[0]?.status || fullIncident.status;

    let nextTaskStatus = lockedAssignment.taskStatus;
    if (markCompleted) {
      nextTaskStatus = ASSIGNMENT_STATUS.COMPLETED;
    } else if (lockedAssignment.taskStatus === ASSIGNMENT_STATUS.ASSIGNED) {
      nextTaskStatus = ASSIGNMENT_STATUS.ON_SITE;
    }

    const updatedAssignment = await tx.assignment.update({
      where: { id: assignment.id },
      data: {
        inspectionNotes,
        ...(repairSummary !== undefined ? { repairSummary } : {}),
        inspectedAt: new Date(),
        taskStatus: nextTaskStatus,
        ...(markCompleted ? { completedAt: new Date() } : {}),
      },
      include: ASSIGNMENT_DETAIL_INCLUDE,
    });

    if (nextTaskStatus !== lockedAssignment.taskStatus) {
      await tx.statusHistory.create({
        data: {
          recordType: 'ASSIGNMENT',
          recordId: assignment.id,
          oldStatus: lockedAssignment.taskStatus,
          newStatus: nextTaskStatus,
          changedBy: requester.id,
          note: inspectionNotes,
        },
      });
    }

    let targetIncidentStatus = null;
    if (
      markCompleted &&
      [INCIDENT_STATUS.ASSIGNED, INCIDENT_STATUS.IN_PROGRESS].includes(
        lockedIncidentStatus
      )
    ) {
      targetIncidentStatus = INCIDENT_STATUS.AWAITING_VERIFICATION;
    } else if (
      !markCompleted &&
      lockedIncidentStatus === INCIDENT_STATUS.ASSIGNED
    ) {
      targetIncidentStatus = INCIDENT_STATUS.IN_PROGRESS;
    }

    if (targetIncidentStatus && targetIncidentStatus !== lockedIncidentStatus) {
      await tx.incident.update({
        where: { id: fullIncident.id },
        data: { status: targetIncidentStatus },
      });

      await tx.statusHistory.create({
        data: {
          recordType: 'INCIDENT',
          recordId: fullIncident.id,
          oldStatus: lockedIncidentStatus,
          newStatus: targetIncidentStatus,
          changedBy: requester.id,
          note: repairSummary || inspectionNotes,
        },
      });

      if (
        targetIncidentStatus === INCIDENT_STATUS.AWAITING_VERIFICATION &&
        fullIncident.locality?.localityHeadId
      ) {
        await createNotification(
          {
            recipientId: fullIncident.locality.localityHeadId,
            title: `Incident #${fullIncident.id} Awaiting Verification`,
            message: `Repair inspection submitted for Incident #${fullIncident.id}.`,
            eventType: 'ASSIGNMENT_UPDATED',
            relatedRecordId: fullIncident.id,
          },
          tx
        );
      }
    }

    return updatedAssignment;
  });
};
