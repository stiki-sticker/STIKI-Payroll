/**
 * STIKI Payroll - Account Management API
 *
 * All account actions require a valid STIKI session.
 * Actor identity and role are derived from the server-side session.
 * Browser-supplied user IDs are used only as target identifiers.
 */

function handleAccountApiAction_(action, body) {
  const authenticatedUser = requireAuthenticatedUser_(body.sessionToken);
  const actor = buildActorContext_(authenticatedUser);

  if (action === "listUserAccounts") {
    return {
      ok: true,
      accounts: listUserAccounts_(actor)
    };
  }

  if (action === "createUserAccount") {
    return createFirebaseLinkedUserAccount_(actor, {
      employeeId: body.employeeId,
      role: body.role
    });
  }

  if (action === "resetUserPassword") {
    return sendFirebaseAccountPasswordReset_(
      actor,
      body.targetUserId
    );
  }

  if (action === "setUserStatus") {
    return setUserStatus_(actor, body.targetUserId, body.status);
  }

  if (action === "setEmployeeEditPermission") {
    requireDeveloper_(authenticatedUser);
    return setEmployeeEditPermission_(actor, body.targetUserId, body.enabled);
  }

  throw new Error("Account action not available.");
}

/**
 * Returns a restricted account directory.
 * Developers can view all roles.
 * Administrators can view Employee accounts only.
 * Employee records and credential fields are never returned.
 */
function listUserAccounts_(actor) {
  const currentActor = requireAdminOrDeveloper_(actor);
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID",
    "Employee_ID",
    "Role",
    "Status",
    "Must_Change_Password",
    "Created_At",
    "Last_Login_At"
  ]);

  const values = sheet.getDataRange().getValues();
  const accounts = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const role = normalizeRole_(row[map.Role]);

    if (!canViewAccountRole_(currentActor.role, role)) {
      continue;
    }

    const mustChangePassword =
      row[map.Must_Change_Password] === true ||
      String(row[map.Must_Change_Password]).toUpperCase() === "TRUE";

    accounts.push({
      userId: String(row[map.User_ID] || "").trim(),
      employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
      role: role,
      status: normalizeStatus_(row[map.Status]),
      mustChangePassword: mustChangePassword,
      canEditEmployees: map.Can_Edit_Employees !== undefined && (row[map.Can_Edit_Employees] === true || String(row[map.Can_Edit_Employees]).toUpperCase() === "TRUE"),
      createdAt: row[map.Created_At] instanceof Date
        ? row[map.Created_At].toISOString()
        : String(row[map.Created_At] || ""),
      lastLoginAt: row[map.Last_Login_At] instanceof Date
        ? row[map.Last_Login_At].toISOString()
        : String(row[map.Last_Login_At] || "")
    });
  }

  return accounts;
}


/**
 * Pure role-visibility policy.
 */
function canViewAccountRole_(actorRole, targetRole) {
  const actor = normalizeRole_(actorRole);
  const target = normalizeRole_(targetRole);

  if (actor === APP_CONFIG.ROLES.DEVELOPER) {
    return [
      APP_CONFIG.ROLES.DEVELOPER,
      APP_CONFIG.ROLES.ADMIN,
      APP_CONFIG.ROLES.EMPLOYEE
    ].includes(target);
  }

  if (actor === APP_CONFIG.ROLES.ADMIN) {
    return target === APP_CONFIG.ROLES.EMPLOYEE;
  }

  return false;
}
