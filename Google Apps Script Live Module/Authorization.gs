/**
 * STIKI Payroll - Central Authorization Helpers
 *
 * All authorization decisions are made on the server.
 * Never accept actor identity or role from browser input.
 */

function requireRole_(user, allowedRoles) {
  if (!user || !user.userId || !user.role) {
    throw new Error("Authenticated user context is required.");
  }

  const current = getUserById_(user.userId);

  if (
    !current ||
    String(current.status).trim().toUpperCase() !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE ||
    String(current.role).trim().toUpperCase() !== String(user.role).trim().toUpperCase()
  ) {
    throw new Error("User authorization is no longer valid.");
  }

  const role = String(current.role).trim().toUpperCase();
  const allowed = Array.isArray(allowedRoles)
    ? allowedRoles.map(value => String(value).trim().toUpperCase())
    : [];

  if (!allowed.includes(role)) {
    throw new Error("You are not authorized to perform this action.");
  }

  return current;
}

function requireDeveloper_(user) {
  return requireRole_(user, [APP_CONFIG.ROLES.DEVELOPER]);
}

function requireAdminOrDeveloper_(user) {
  return requireRole_(user, [
    APP_CONFIG.ROLES.DEVELOPER,
    APP_CONFIG.ROLES.ADMIN
  ]);
}

function requireAnyAuthenticatedRole_(user) {
  return requireRole_(user, Object.values(APP_CONFIG.ROLES));
}

/**
 * Builds a trusted actor context for existing User.gs functions.
 * The caller must pass a server-authenticated user object.
 */
function buildActorContext_(authenticatedUser) {
  const current = requireAnyAuthenticatedRole_(authenticatedUser);

  return {
    userId: current.userId,
    role: String(current.role).trim().toUpperCase()
  };
}


/** Server-side employee edit permission: Developer bypass; Admin requires explicit grant. */
function requireEmployeeEditPermission_(user) {
  const current = requireAdminOrDeveloper_(user);
  if (String(current.role).trim().toUpperCase() === APP_CONFIG.ROLES.DEVELOPER) return current;
  if (current.role !== APP_CONFIG.ROLES.ADMIN || current.canEditEmployees !== true) {
    throw new Error("You do not have permission to edit employee records.");
  }
  return current;
}
