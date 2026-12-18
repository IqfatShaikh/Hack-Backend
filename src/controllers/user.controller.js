import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import {
  createUserByAdmin,
  getGroundTeamTasks,
  getLocalityMembers,
  getUserById,
  listUsers,
  updateMyProfile,
  updateUserByAdmin,
  updateUserRole,
  updateUserStatus,
} from '../services/user.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * POST /api/v1/users
 * Admin-only endpoint to create ADMIN, LOCALITY_HEAD, GROUND_TEAM, or CITIZEN users.
 */
export const createUser = asyncHandler(async (req, res) => {
  const user = await createUserByAdmin(req.body);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.CREATED,
    message: API_MESSAGES.USER_CREATED,
    data: { user },
  });
});

/**
 * GET /api/v1/users
 * Lists users scoped by caller role (ADMIN: all, LOCALITY_HEAD: own locality only).
 */
export const getUsers = asyncHandler(async (req, res) => {
  const users = await listUsers({
    requester: req.user,
    filters: req.query,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.USERS_FETCHED,
    data: { users },
  });
});

/**
 * GET /api/v1/users/:id
 * Retrieves user details respecting role and locality isolation.
 */
export const getUser = asyncHandler(async (req, res) => {
  const user = await getUserById({
    requester: req.user,
    targetUserId: req.params.id,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.USER_FETCHED,
    data: { user },
  });
});

/**
 * PATCH /api/v1/users/:id/status
 * Admin-only account activation / deactivation endpoint.
 */
export const setUserStatus = asyncHandler(async (req, res) => {
  const user = await updateUserStatus({
    adminId: req.user.id,
    targetUserId: req.params.id,
    isActive: req.body.isActive,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.USER_STATUS_UPDATED,
    data: { user },
  });
});

/**
 * PATCH /api/v1/users/:id/role
 * Admin-only controlled role & locality assignment endpoint.
 */
export const setUserRole = asyncHandler(async (req, res) => {
  const user = await updateUserRole({
    adminId: req.user.id,
    targetUserId: req.params.id,
    role: req.body.role,
    localityId: req.body.localityId,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.USER_ROLE_UPDATED,
    data: { user },
  });
});

/**
 * GET /api/v1/users/localities/:localityId/members
 * Locality-scoped access endpoint for ADMIN and LOCALITY_HEAD.
 */
export const getLocalityUsers = asyncHandler(async (req, res) => {
  const locality = await getLocalityMembers(req.params.localityId);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.USERS_FETCHED,
    data: { locality },
  });
});

/**
 * GET /api/v1/users/me
 * Returns the authenticated user's own profile and locality details.
 */
export const getMyProfile = asyncHandler(async (req, res) => {
  const user = await getUserById({
    requester: req.user,
    targetUserId: req.user.id,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.PROFILE_FETCHED,
    data: { user },
  });
});

/**
 * PATCH /api/v1/users/me
 * Updates permitted self-service profile fields (name, phone).
 */
export const updateMyProfileHandler = asyncHandler(async (req, res) => {
  const user = await updateMyProfile({
    userId: req.user.id,
    name: req.body.name,
    phone: req.body.phone,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.PROFILE_UPDATED,
    data: { user },
  });
});

/**
 * PATCH /api/v1/users/:id
 * Admin-only endpoint to update permitted user details and locality assignment.
 */
export const updateUser = asyncHandler(async (req, res) => {
  const user = await updateUserByAdmin({
    adminId: req.user.id,
    targetUserId: req.params.id,
    name: req.body.name,
    phone: req.body.phone,
    localityId: req.body.localityId,
    role: req.body.role,
  });
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.USER_UPDATED,
    data: { user },
  });
});

/**
 * GET /api/v1/users/me/tasks
 * Lists tasks assigned to the authenticated Ground Team member.
 */
export const getMyTasks = asyncHandler(async (req, res) => {
  const tasks = await getGroundTeamTasks(req.user.id);
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Assigned tasks fetched successfully',
    data: { tasks },
  });
});

/**
 * GET /api/v1/users/tasks/:assignmentId
 * Task-scoped endpoint verifying Ground Team / Locality Head / Admin ownership.
 */
export const getTaskById = asyncHandler(async (req, res) => {
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: 'Assignment task fetched successfully',
    data: { task: req.assignment },
  });
});
