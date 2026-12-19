import { prisma } from '../config/database.js';
import {
  PUBLIC_COMPLAINT_STATUS,
  PUBLIC_WATER_AUTHORITIES,
} from '../constants/authorities.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';
import { COUNTER_COLLECTIONS, getNextSequenceId } from '../utils/idGenerator.js';

const getPermittedLocalityIds = (user) => {
  const ids = new Set(user.headedLocalityIds || []);
  if (user.localityId) {
    ids.add(user.localityId);
  }
  return Array.from(ids);
};

const COMPLAINT_INCLUDE = {
  incident: {
    select: {
      id: true,
      category: true,
      status: true,
      address: true,
      localityId: true,
    },
  },
  locality: {
    select: {
      id: true,
      name: true,
    },
  },
  citizen: {
    select: {
      id: true,
      name: true,
    },
  },
};

export const listOfficialAuthorities = () => {
  return PUBLIC_WATER_AUTHORITIES;
};

const assertComplaintAccess = async ({ requester, complaintId, write = false }) => {
  const complaint = await prisma.publicComplaint.findUnique({
    where: { id: complaintId },
    include: COMPLAINT_INCLUDE,
  });

  if (!complaint) {
    throw ApiError.notFound('Public complaint record not found');
  }

  if (requester.role === ROLES.ADMIN) {
    return complaint;
  }

  if (!write && requester.role === ROLES.LOCALITY_HEAD) {
    const permittedIds = getPermittedLocalityIds(requester);
    if (complaint.localityId && permittedIds.includes(complaint.localityId)) {
      return complaint;
    }
    throw ApiError.forbidden('You do not have access to this public complaint');
  }

  if (complaint.citizenId !== requester.id) {
    throw ApiError.forbidden('You do not have access to this public complaint');
  }

  return complaint;
};

/**
 * Creates a public grievance tracking record guided toward verified official channels.
 * Never fabricates automated submission without external reference confirmation.
 */
export const createPublicComplaint = async ({ requester, payload }) => {
  const authority = PUBLIC_WATER_AUTHORITIES.find(
    (a) => a.authorityCode === payload.authorityCode
  );
  if (!authority) {
    throw ApiError.badRequest('Invalid authorityCode');
  }

  let resolvedLocalityId = payload.localityId ?? requester.localityId ?? null;

  if (payload.incidentId) {
    const incident = await prisma.incident.findUnique({
      where: { id: payload.incidentId },
      select: { id: true, reporterId: true, localityId: true },
    });
    if (!incident) {
      throw ApiError.notFound('Linked incident not found');
    }
    if (requester.role === ROLES.CITIZEN && incident.reporterId !== requester.id) {
      throw ApiError.forbidden('You can only link public complaints to your own incidents');
    }
    resolvedLocalityId = incident.localityId;

    const existingForIncident = await prisma.publicComplaint.findFirst({
      where: {
        citizenId: requester.id,
        incidentId: payload.incidentId,
        authorityCode: authority.authorityCode,
      },
      select: { id: true },
    });
    if (existingForIncident) {
      throw ApiError.conflict(
        `A public complaint record already exists for incident #${payload.incidentId} under ${authority.authorityCode}`
      );
    }
  } else if (resolvedLocalityId) {
    const locality = await prisma.locality.findUnique({
      where: { id: resolvedLocalityId },
      select: { id: true },
    });
    if (!locality) {
      throw ApiError.notFound('Locality not found');
    }
  }

  if (payload.externalReferenceNumber) {
    const dupRef = await prisma.publicComplaint.findFirst({
      where: {
        authorityCode: authority.authorityCode,
        externalReferenceNumber: payload.externalReferenceNumber,
      },
      select: { id: true },
    });
    if (dupRef) {
      throw ApiError.conflict(
        'A public complaint with this external reference number already exists for this authority'
      );
    }
  }

  const hasRef = Boolean(payload.externalReferenceNumber);
  const complaintId = await getNextSequenceId(prisma, COUNTER_COLLECTIONS.PUBLIC_COMPLAINTS);

  return prisma.publicComplaint.create({
    data: {
      id: complaintId,
      incidentId: payload.incidentId ?? null,
      citizenId: requester.id,
      localityId: resolvedLocalityId,
      authorityCode: authority.authorityCode,
      authorityName: authority.authorityName,
      officialChannelUrl: authority.officialChannelUrl,
      externalReferenceNumber: payload.externalReferenceNumber ?? null,
      submissionStatus: hasRef
        ? PUBLIC_COMPLAINT_STATUS.SUBMITTED
        : PUBLIC_COMPLAINT_STATUS.NOT_SUBMITTED,
      submittedAt: hasRef ? new Date() : null,
      remarks: payload.remarks ?? null,
    },
    include: COMPLAINT_INCLUDE,
  });
};

export const listMyPublicComplaints = async ({ requester, filters }) => {
  const where = {
    ...(requester.role === ROLES.ADMIN ? {} : { citizenId: requester.id }),
    ...(filters.status ? { submissionStatus: filters.status } : {}),
    ...(filters.authorityCode ? { authorityCode: filters.authorityCode } : {}),
    ...(filters.incidentId ? { incidentId: filters.incidentId } : {}),
  };

  return prisma.publicComplaint.findMany({
    where,
    include: COMPLAINT_INCLUDE,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
};

export const getPublicComplaintById = async ({ requester, complaintId }) => {
  return assertComplaintAccess({ requester, complaintId, write: false });
};

export const updatePublicComplaintReference = async ({
  requester,
  complaintId,
  externalReferenceNumber,
  submittedAt,
  remarks,
}) => {
  const existing = await assertComplaintAccess({ requester, complaintId, write: true });

  const dupRef = await prisma.publicComplaint.findFirst({
    where: {
      authorityCode: existing.authorityCode,
      externalReferenceNumber,
      id: { not: complaintId },
    },
    select: { id: true },
  });
  if (dupRef) {
    throw ApiError.conflict(
      'Another record already uses this external reference number for the selected authority'
    );
  }

  return prisma.publicComplaint.update({
    where: { id: complaintId },
    data: {
      externalReferenceNumber,
      submissionStatus:
        existing.submissionStatus === PUBLIC_COMPLAINT_STATUS.NOT_SUBMITTED
          ? PUBLIC_COMPLAINT_STATUS.SUBMITTED
          : existing.submissionStatus,
      submittedAt: submittedAt ? new Date(submittedAt) : existing.submittedAt ?? new Date(),
      ...(remarks !== undefined ? { remarks } : {}),
    },
    include: COMPLAINT_INCLUDE,
  });
};

export const addPublicComplaintFollowUp = async ({
  requester,
  complaintId,
  remarks,
}) => {
  const existing = await assertComplaintAccess({ requester, complaintId, write: true });

  const stamp = new Date().toISOString();
  const combinedRemarks = existing.remarks
    ? `${existing.remarks}\n[${stamp}] ${remarks}`
    : `[${stamp}] ${remarks}`;

  return prisma.publicComplaint.update({
    where: { id: complaintId },
    data: {
      lastFollowUpAt: new Date(),
      remarks: combinedRemarks,
    },
    include: COMPLAINT_INCLUDE,
  });
};

export const updatePublicComplaintStatus = async ({
  requester,
  complaintId,
  submissionStatus,
  remarks,
}) => {
  const existing = await assertComplaintAccess({ requester, complaintId, write: true });

  if (
    submissionStatus !== PUBLIC_COMPLAINT_STATUS.NOT_SUBMITTED &&
    !existing.externalReferenceNumber
  ) {
    throw ApiError.badRequest(
      'An external reference number is required before marking a public complaint as submitted or progressed'
    );
  }

  return prisma.publicComplaint.update({
    where: { id: complaintId },
    data: {
      submissionStatus,
      ...(remarks !== undefined ? { remarks } : {}),
    },
    include: COMPLAINT_INCLUDE,
  });
};
