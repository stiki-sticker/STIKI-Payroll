
/**
 * STIKI Payroll - User Account Management
 *
 * Account creation, lookup, password reset and account status.
 * All management functions require a verified actor supplied
 * by the authentication/API layer.
 */

function getUsersSheet_() {
  return getSheet_(APP_CONFIG.SHEETS.USERS);
}


function getHeaderMap_(sheet) {
  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getDisplayValues()[0];

  const map = {};

  headers.forEach(function(header, index) {
    map[String(header).trim()] = index;
  });

  return map;
}


function requireColumns_(map, required) {
  required.forEach(function(name) {
    if (map[name] === undefined) {
      throw new Error("Missing required column: " + name);
    }
  });
}


function normalizeEmployeeId_(employeeId) {
  return String(employeeId || "").trim().toUpperCase();
}


function getUserByEmployeeId_(employeeId) {
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID",
    "Employee_ID",
    "Password_Hash",
    "Password_Salt",
    "Role",
    "Status",
    "Must_Change_Password"
  ]);

  const values = sheet.getDataRange().getValues();
  const target = normalizeEmployeeId_(employeeId);

  for (let i = 1; i < values.length; i++) {
    if (
      normalizeEmployeeId_(values[i][map.Employee_ID]) === target
    ) {
      return {
        rowNumber: i + 1,
        userId: String(values[i][map.User_ID]),
        employeeId: String(values[i][map.Employee_ID]),
        passwordHash: String(values[i][map.Password_Hash]),
        passwordSalt: String(values[i][map.Password_Salt]),
        role: String(values[i][map.Role]),
        status: String(values[i][map.Status]),
        mustChangePassword:
          values[i][map.Must_Change_Password] === true ||
          String(values[i][map.Must_Change_Password]).toUpperCase() === "TRUE"
      };
    }
  }

  return null;
}


function getUserById_(userId) {
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID",
    "Employee_ID",
    "Role",
    "Status",
    "Must_Change_Password"
  ]);

  const values = sheet.getDataRange().getValues();

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][map.User_ID]) === String(userId)) {
      return {
        rowNumber: i + 1,
        userId: String(values[i][map.User_ID]),
        employeeId: String(values[i][map.Employee_ID]),
        role: String(values[i][map.Role]),
        status: String(values[i][map.Status]),
        mustChangePassword:
          values[i][map.Must_Change_Password] === true ||
          String(values[i][map.Must_Change_Password]).toUpperCase() === "TRUE"
      };
    }
  }

  return null;
}


function assertActor_(actor) {
  if (!actor || !actor.userId || !actor.role) {
    throw new Error("Authenticated user context is required.");
  }

  const currentUser = getUserById_(actor.userId);

  if (!currentUser ||
      currentUser.status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE ||
      currentUser.role !== actor.role) {
    throw new Error("Invalid or inactive user context.");
  }

  return currentUser;
}


function assertCanManageRole_(actorRole, targetRole) {
  if (targetRole === APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Developer accounts cannot be created here.");
  }

  if (actorRole === APP_CONFIG.ROLES.DEVELOPER) {
    return;
  }

  if (actorRole === APP_CONFIG.ROLES.ADMIN &&
      targetRole === APP_CONFIG.ROLES.EMPLOYEE) {
    return;
  }

  throw new Error("You are not authorized to manage this account.");
}


function employeeRecordExists_(employeeId) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, ["Employee_ID"]);

  const values = sheet.getDataRange().getValues();
  const target = normalizeEmployeeId_(employeeId);

  for (let i = 1; i < values.length; i++) {
    if (normalizeEmployeeId_(values[i][map.Employee_ID]) === target) {
      return true;
    }
  }

  return false;
}


/**
 * Creates an account for an existing employee.
 *
 * data = {
 *   employeeId: "S0001",
 *   role: "EMPLOYEE" or "ADMIN",
 *   temporaryPassword: "..."
 * }
 */
function createUserAccount_(actor, data) {
  const currentActor = assertActor_(actor);

  if (!data) {
    throw new Error("Account information is required.");
  }

  const employeeId = normalizeEmployeeId_(data.employeeId);
  const role = String(data.role || "").trim().toUpperCase();
  const temporaryPassword = String(data.temporaryPassword || "");

  if (!employeeId) {
    throw new Error("Employee ID is required.");
  }

  if (![
    APP_CONFIG.ROLES.ADMIN,
    APP_CONFIG.ROLES.EMPLOYEE
  ].includes(role)) {
    throw new Error("Invalid account role.");
  }

  assertCanManageRole_(currentActor.role, role);

  if (!employeeRecordExists_(employeeId)) {
    throw new Error("Employee record does not exist.");
  }

  const passwordData = hashPassword_(temporaryPassword);
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  const required = [
    "User_ID",
    "Employee_ID",
    "Password_Hash",
    "Password_Salt",
    "Role",
    "Status",
    "Must_Change_Password",
    "Failed_Login_Attempts",
    "Locked_Until",
    "Last_Login_At",
    "Created_At",
    "Created_By",
    "Updated_At"
  ];

  requireColumns_(map, required);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let newUserId;

  try {
    if (getUserByEmployeeId_(employeeId)) {
      throw new Error("An account already exists for this employee.");
    }

    newUserId = "USR-" + Utilities.getUuid();

    const row = new Array(sheet.getLastColumn()).fill("");

    row[map.User_ID] = newUserId;
    row[map.Employee_ID] = employeeId;
    row[map.Password_Hash] = passwordData.hash;
    row[map.Password_Salt] = passwordData.salt;
    row[map.Role] = role;
    row[map.Status] = APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
    row[map.Must_Change_Password] = true;
    row[map.Failed_Login_Attempts] = 0;
    row[map.Locked_Until] = "";
    row[map.Last_Login_At] = "";
    row[map.Created_At] = new Date();
    row[map.Created_By] = currentActor.userId;
    row[map.Updated_At] = new Date();

    sheet.appendRow(row);

  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    currentActor.userId,
    currentActor.role,
    "CREATE_USER",
    "USER",
    newUserId,
    { employeeId: employeeId, role: role }
  );

  return {
    ok: true,
    userId: newUserId,
    employeeId: employeeId,
    role: role,
    mustChangePassword: true
  };
}


/**
 * Resets an account password.
 * The account must change the temporary password at next login.
 */
function resetUserPassword_(actor, targetUserId, temporaryPassword) {
  const currentActor = assertActor_(actor);
  const target = getUserById_(targetUserId);

  if (!target) {
    throw new Error("Target account not found.");
  }

  if (target.role === APP_CONFIG.ROLES.DEVELOPER &&
      currentActor.role !== APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Administrators cannot reset the developer password.");
  }

  if (currentActor.role === APP_CONFIG.ROLES.ADMIN &&
      target.role !== APP_CONFIG.ROLES.EMPLOYEE) {
    throw new Error("Administrators can only reset employee passwords.");
  }

  const passwordData = hashPassword_(String(temporaryPassword || ""));
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Password_Hash",
    "Password_Salt",
    "Must_Change_Password",
    "Failed_Login_Attempts",
    "Locked_Until",
    "Updated_At"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    sheet.getRange(target.rowNumber, map.Password_Hash + 1)
      .setValue(passwordData.hash);

    sheet.getRange(target.rowNumber, map.Password_Salt + 1)
      .setValue(passwordData.salt);

    sheet.getRange(target.rowNumber, map.Must_Change_Password + 1)
      .setValue(true);

    sheet.getRange(target.rowNumber, map.Failed_Login_Attempts + 1)
      .setValue(0);

    sheet.getRange(target.rowNumber, map.Locked_Until + 1)
      .clearContent();

    sheet.getRange(target.rowNumber, map.Updated_At + 1)
      .setValue(new Date());

  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    currentActor.userId,
    currentActor.role,
    "RESET_PASSWORD",
    "USER",
    targetUserId,
    { employeeId: target.employeeId }
  );

  return {
    ok: true,
    message: "Password reset. User must change it at next login."
  };
}


/**
 * Activates or deactivates an account.
 */
function setUserStatus_(actor, targetUserId, newStatus) {
  const currentActor = assertActor_(actor);
  const target = getUserById_(targetUserId);

  if (!target) {
    throw new Error("Target account not found.");
  }

  const status = String(newStatus || "").trim().toUpperCase();

  if (![
    APP_CONFIG.ACCOUNT_STATUS.ACTIVE,
    APP_CONFIG.ACCOUNT_STATUS.INACTIVE,
    APP_CONFIG.ACCOUNT_STATUS.LOCKED
  ].includes(status)) {
    throw new Error("Invalid account status.");
  }

  if (target.role === APP_CONFIG.ROLES.DEVELOPER &&
      currentActor.role !== APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Developer account is protected.");
  }

  if (currentActor.role === APP_CONFIG.ROLES.ADMIN &&
      target.role !== APP_CONFIG.ROLES.EMPLOYEE) {
    throw new Error("Administrators can only manage employee accounts.");
  }

  if (target.userId === currentActor.userId &&
      status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
    throw new Error("You cannot deactivate or lock your own account.");
  }

  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, ["Status", "Updated_At"]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    if (target.role === APP_CONFIG.ROLES.ADMIN &&
        status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {

      const values = sheet.getDataRange().getValues();

      const activeAdmins = values.slice(1).filter(function(row) {
        return String(row[map.Role]) === APP_CONFIG.ROLES.ADMIN &&
          String(row[map.Status]) === APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
      }).length;

      if (activeAdmins <= 1) {
        throw new Error("Cannot deactivate the last active administrator.");
      }
    }

    sheet.getRange(target.rowNumber, map.Status + 1)
      .setValue(status);

    sheet.getRange(target.rowNumber, map.Updated_At + 1)
      .setValue(new Date());

  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    currentActor.userId,
    currentActor.role,
    "CHANGE_USER_STATUS",
    "USER",
    targetUserId,
    { employeeId: target.employeeId, status: status }
  );

  return {
    ok: true,
    userId: targetUserId,
    status: status
  };
}
