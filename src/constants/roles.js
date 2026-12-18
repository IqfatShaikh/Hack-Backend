/**
 * AQUANEX Platform User Roles matching Prisma UserRole enum.
 */
export const ROLES = Object.freeze({
  ADMIN: 'ADMIN',
  LOCALITY_HEAD: 'LOCALITY_HEAD',
  GROUND_TEAM: 'GROUND_TEAM',
  CITIZEN: 'CITIZEN',
});

export const ALL_ROLES = Object.freeze(Object.values(ROLES));
export const PRIVILEGED_ROLES = Object.freeze([
  ROLES.ADMIN,
  ROLES.LOCALITY_HEAD,
  ROLES.GROUND_TEAM,
]);
