/**
 * STIKI Payroll - User Account Management
 *
 * Complete account-management implementation.
 * Management functions require a trusted actor created by the API layer.
 * All mutations revalidate authorization while holding the script lock.
 */

function getUsersSheet_() {
  return getSheet_(APP_CONFIG.SHEETS.USERS);
}

function getHeaderMap_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 1) {
    throw new Error("Sheet has no header row: " + sheet.getName());
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const map = {};

  headers.forEach(function(header, index) {
    const name = String(header || "").trim();
    if (!name) return;

    if (map[name] !== undefined) {
      throw new Error("Duplicate column header '" + name + "' in " + sheet.getName() + ".");
    }

    map[name] = index;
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

function normalizeRole_(role) {
  return String(role || "").trim().toUpperCase();
}

function normalizeStatus_(status) {
  return String(status || "").trim().toUpperCase();
}

/**
 * Blocks account operations for employee records permanently deleted from STIKI.
 * The marker is retained on the employee tombstone after personal fields are cleared.
 */
function assertEmployeeNotPermanentlyDeleted_(employeeId) {
  const target = normalizeEmployeeId_(employeeId);
  if (!target) return;

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "Permanently_Deleted_At"]);

  const values = sheet.getDataRange().getValues();
  let found = false;
  for (let i = 1; i < values.length; i++) {
    if (normalizeEmployeeId_(values[i][map.Employee_ID]) !== target) continue;
    if (found) throw new Error("Duplicate employee records detected.");
    found = true;
    if (values[i][map.Permanently_Deleted_At]) {
      throw new Error("This employee was permanently deleted. Account actions are disabled.");
    }
  }
  if (!found) throw new Error("The linked employee record was not found.");
}

/**
 * Finds exactly one account for an Employee_ID.
 * Duplicate records are treated as a data-integrity failure.
 */
function getUserByEmployeeId_(employeeId) {
  const target = normalizeEmployeeId_(employeeId);
  if (!target) return null;

  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID", "Employee_ID", "Password_Hash", "Password_Salt",
    "Role", "Status", "Must_Change_Password"
  ]);

  const values = sheet.getDataRange().getValues();
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    if (normalizeEmployeeId_(values[i][map.Employee_ID]) === target) {
      matches.push({ rowNumber: i + 1, row: values[i] });
    }
  }

  if (matches.length > 1) {
    throw new Error("Duplicate user accounts found for this employee. Contact the system administrator.");
  }

  if (matches.length === 0) return null;

  const match = matches[0];
  const row = match.row;

  return {
    rowNumber: match.rowNumber,
    userId: String(row[map.User_ID] || "").trim(),
    employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
    passwordHash: String(row[map.Password_Hash] || ""),
    passwordSalt: String(row[map.Password_Salt] || ""),
    role: normalizeRole_(row[map.Role]),
    status: normalizeStatus_(row[map.Status]),
    mustChangePassword:
      row[map.Must_Change_Password] === true ||
      String(row[map.Must_Change_Password]).toUpperCase() === "TRUE",
    canEditEmployees: map.Can_Edit_Employees !== undefined && (row[map.Can_Edit_Employees] === true || String(row[map.Can_Edit_Employees]).toUpperCase() === "TRUE"),
    accountGeneration: map.Account_Generation !== undefined ? String(row[map.Account_Generation] || "").trim() : ""
  };
}

/**
 * Finds exactly one account by User_ID.
 */
function getUserById_(userId) {
  const target = String(userId || "").trim();
  if (!target) return null;

  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID", "Employee_ID", "Role", "Status", "Must_Change_Password"
  ]);

  const values = sheet.getDataRange().getValues();
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][map.User_ID] || "").trim() === target) {
      matches.push({ rowNumber: i + 1, row: values[i] });
    }
  }

  if (matches.length > 1) {
    throw new Error("Duplicate User_ID records detected. Contact the system administrator.");
  }

  if (!matches.length) return null;

  const match = matches[0];
  const row = match.row;

  return {
    rowNumber: match.rowNumber,
    userId: String(row[map.User_ID] || "").trim(),
    employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
    role: normalizeRole_(row[map.Role]),
    status: normalizeStatus_(row[map.Status]),
    mustChangePassword:
      row[map.Must_Change_Password] === true ||
      String(row[map.Must_Change_Password]).toUpperCase() === "TRUE",
    canEditEmployees: map.Can_Edit_Employees !== undefined && (row[map.Can_Edit_Employees] === true || String(row[map.Can_Edit_Employees]).toUpperCase() === "TRUE"),
    accountGeneration: map.Account_Generation !== undefined ? String(row[map.Account_Generation] || "").trim() : ""
  };
}

/**
 * Revalidates the actor against the current Users sheet.
 */
function assertActor_(actor) {
  if (!actor || !actor.userId || !actor.role) {
    throw new Error("Authenticated user context is required.");
  }

  const currentUser = getUserById_(actor.userId);
  const suppliedRole = normalizeRole_(actor.role);

  if (
    !currentUser ||
    currentUser.status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE ||
    currentUser.role !== suppliedRole
  ) {
    throw new Error("Invalid or inactive user context.");
  }

  return currentUser;
}

function assertCanManageRole_(actorRole, targetRole) {
  const actor = normalizeRole_(actorRole);
  const target = normalizeRole_(targetRole);

  if (target === APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Developer accounts cannot be created here.");
  }

  if (actor === APP_CONFIG.ROLES.DEVELOPER) return;

  if (
    actor === APP_CONFIG.ROLES.ADMIN &&
    target === APP_CONFIG.ROLES.EMPLOYEE
  ) return;

  throw new Error("You are not authorized to manage this account.");
}

/**
 * Requires exactly one matching employee record.
 */
function employeeRecordExists_(employeeId) {
  const target = normalizeEmployeeId_(employeeId);
  if (!target) return false;

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID"]);

  const values = sheet.getDataRange().getValues();
  let matches = 0;

  for (let i = 1; i < values.length; i++) {
    if (normalizeEmployeeId_(values[i][map.Employee_ID]) === target) {
      matches++;
    }
  }

  if (matches > 1) {
    throw new Error("Duplicate employee records found. Resolve the employee records before creating an account.");
  }

  return matches === 1;
}

/**
 * Revokes all active sessions for a user.
 * The caller MUST already hold the script lock.
 */
function revokeUserSessionsUnlocked_(userId) {
  const targetUserId = String(userId || "").trim();
  if (!targetUserId) return 0;

  const sheet = getSheet_(APP_CONFIG.SHEETS.SESSIONS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["User_ID", "Revoked_At"]);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;

  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const now = new Date();
  let revoked = 0;

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (
      String(row[map.User_ID] || "").trim() === targetUserId &&
      !row[map.Revoked_At]
    ) {
      sheet.getRange(i + 2, map.Revoked_At + 1).setValue(now);
      revoked++;
    }
  }

  return revoked;
}

/**
 * Creates an account for an existing employee.
 * data = { employeeId, role, temporaryPassword }
 */
function createUserAccount_(actor, data) {
  if (!data) throw new Error("Account information is required.");

  const employeeId = normalizeEmployeeId_(data.employeeId);
  const role = normalizeRole_(data.role);
  const temporaryPassword = data.temporaryPassword;

  if (!employeeId) throw new Error("Employee ID is required.");

  if (![APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.EMPLOYEE].includes(role)) {
    throw new Error("Invalid account role.");
  }

  // hashPassword_ enforces the existing 6-12 character password policy.
  const passwordData = hashPassword_(temporaryPassword);
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID", "Employee_ID", "Password_Hash", "Password_Salt",
    "Role", "Status", "Must_Change_Password", "Failed_Login_Attempts",
    "Locked_Until", "Last_Login_At", "Created_At", "Created_By", "Updated_At", "Account_Generation"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let newUserId;

  try {
    const currentActor = assertActor_(actor);
    assertCanManageRole_(currentActor.role, role);

    if (!employeeRecordExists_(employeeId)) {
      throw new Error("Employee record does not exist.");
    }

    if (getUserByEmployeeId_(employeeId)) {
      throw new Error("An account already exists for this employee.");
    }

    newUserId = getNextStikiUserIdUnlocked_();
    const row = new Array(sheet.getLastColumn()).fill("");

    row[map.User_ID] = newUserId;
    row[map.Account_Generation] = Utilities.getUuid();
    row[map.Employee_ID] = employeeId;
    row[map.Password_Hash] = passwordData.hash;
    row[map.Password_Salt] = passwordData.salt;
    row[map.Role] = role;
    row[map.Status] = APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
    row[map.Must_Change_Password] = true;
    if (map.Can_Edit_Employees !== undefined) row[map.Can_Edit_Employees] = false;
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
    actor.userId, normalizeRole_(actor.role), "CREATE_USER", "USER",
    newUserId, { employeeId: employeeId, role: role }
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
 * Resets an account password and revokes all of its existing sessions.
 */
function resetUserPassword_(actor, targetUserId, temporaryPassword) {
  const passwordData = hashPassword_(temporaryPassword);
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Password_Hash", "Password_Salt", "Must_Change_Password",
    "Failed_Login_Attempts", "Locked_Until", "Updated_At"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let currentActor;
  let target;

  try {
    currentActor = assertActor_(actor);
    target = getUserById_(targetUserId);

    if (!target) throw new Error("Target account not found.");
    if (target.employeeId) assertEmployeeNotPermanentlyDeleted_(target.employeeId);

    if (
      target.role === APP_CONFIG.ROLES.DEVELOPER &&
      currentActor.role !== APP_CONFIG.ROLES.DEVELOPER
    ) {
      throw new Error("Administrators cannot reset the developer password.");
    }

    if (
      currentActor.role === APP_CONFIG.ROLES.ADMIN &&
      target.role !== APP_CONFIG.ROLES.EMPLOYEE
    ) {
      throw new Error("Administrators can only reset employee passwords.");
    }

    sheet.getRange(target.rowNumber, map.Password_Hash + 1).setValue(passwordData.hash);
    sheet.getRange(target.rowNumber, map.Password_Salt + 1).setValue(passwordData.salt);
    sheet.getRange(target.rowNumber, map.Must_Change_Password + 1).setValue(true);
    sheet.getRange(target.rowNumber, map.Failed_Login_Attempts + 1).setValue(0);
    sheet.getRange(target.rowNumber, map.Locked_Until + 1).clearContent();
    sheet.getRange(target.rowNumber, map.Updated_At + 1).setValue(new Date());

    revokeUserSessionsUnlocked_(target.userId);
  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    currentActor.userId, currentActor.role, "RESET_PASSWORD", "USER",
    target.userId, { employeeId: target.employeeId, sessionsRevoked: true }
  );

  return {
    ok: true,
    message: "Password reset. User must sign in again and change the temporary password."
  };
}

/**
 * Activates, deactivates or locks an account.
 * Non-active status revokes all sessions for the target account.
 */
/**
 * Activates, deactivates or locks an account and synchronizes the linked
 * employee's employment status for ACTIVE/INACTIVE account transitions.
 *
 * LOCKED is an access-control state, not an employment state, so it does not
 * modify the employee record. INACTIVE and ACTIVE account states map to the
 * same employee statuses. Archived employees cannot have their accounts
 * activated until the employee is restored.
 *
 * All sheet mutations happen under one script lock. Non-active account states
 * revoke all existing sessions.
 */
function setUserStatus_(actor, targetUserId, newStatus) {
  const status = normalizeStatus_(newStatus);

  if (![
    APP_CONFIG.ACCOUNT_STATUS.ACTIVE,
    APP_CONFIG.ACCOUNT_STATUS.INACTIVE,
    APP_CONFIG.ACCOUNT_STATUS.LOCKED
  ].includes(status)) {
    throw new Error("Invalid account status.");
  }

  const userSheet = getUsersSheet_();
  const userMap = getHeaderMap_(userSheet);
  requireColumns_(userMap, ["Status", "Updated_At", "Role", "User_ID", "Employee_ID"]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let currentActor;
  let target;
  let employeeSheet = null;
  let employeeMap = null;
  let employeeRowNumber = 0;
  let previousEmployeeStatus = "";
  let employeeStatusChanged = false;
  let previousUserStatus = "";

  try {
    currentActor = assertActor_(actor);
    target = getUserById_(targetUserId);

    if (!target) throw new Error("Target account not found.");
    if (target.employeeId) assertEmployeeNotPermanentlyDeleted_(target.employeeId);

    if (
      target.role === APP_CONFIG.ROLES.DEVELOPER &&
      currentActor.role !== APP_CONFIG.ROLES.DEVELOPER
    ) {
      throw new Error("Developer account is protected.");
    }

    if (
      currentActor.role === APP_CONFIG.ROLES.ADMIN &&
      target.role !== APP_CONFIG.ROLES.EMPLOYEE
    ) {
      throw new Error("Administrators can only manage employee accounts.");
    }

    if (
      target.userId === currentActor.userId &&
      status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
    ) {
      throw new Error("You cannot deactivate or lock your own account.");
    }

    if (
      target.role === APP_CONFIG.ROLES.ADMIN &&
      target.status === APP_CONFIG.ACCOUNT_STATUS.ACTIVE &&
      status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
    ) {
      const values = userSheet.getDataRange().getValues();
      const activeAdmins = values.slice(1).filter(function(row) {
        return normalizeRole_(row[userMap.Role]) === APP_CONFIG.ROLES.ADMIN &&
          normalizeStatus_(row[userMap.Status]) === APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
      }).length;

      if (activeAdmins <= 1) {
        throw new Error("Cannot deactivate the last active administrator.");
      }
    }

    // Resolve and validate the linked employee before changing the account.
    // This prevents activating an archived employee through User Management.
    if (
      target.employeeId &&
      (status === APP_CONFIG.ACCOUNT_STATUS.ACTIVE ||
       status === APP_CONFIG.ACCOUNT_STATUS.INACTIVE)
    ) {
      employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
      employeeMap = getHeaderMap_(employeeSheet);
      requireColumns_(employeeMap, ["Employee_ID", "Status", "Updated_At"]);

      const employeeValues = employeeSheet.getDataRange().getValues();
      for (let i = 1; i < employeeValues.length; i++) {
        if (normalizeEmployeeId_(employeeValues[i][employeeMap.Employee_ID]) !== target.employeeId) {
          continue;
        }
        if (employeeRowNumber) {
          throw new Error("Duplicate employee records found for this account. Resolve the employee records before changing account status.");
        }
        employeeRowNumber = i + 1;
        previousEmployeeStatus = normalizeStatus_(employeeValues[i][employeeMap.Status]);
      }

      if (!employeeRowNumber) {
        throw new Error("The linked employee record was not found. Account status was not changed.");
      }

      if (
        status === APP_CONFIG.ACCOUNT_STATUS.ACTIVE &&
        previousEmployeeStatus === "ARCHIVED"
      ) {
        throw new Error("This employee is ARCHIVED. Restore the employee before activating the linked account.");
      }
    }

    previousUserStatus = target.status;

    // Account and employee status changes are performed while holding the
    // same lock so concurrent lifecycle operations cannot interleave.
    userSheet.getRange(target.rowNumber, userMap.Status + 1).setValue(status);
    userSheet.getRange(target.rowNumber, userMap.Updated_At + 1).setValue(new Date());

    if (
      employeeRowNumber &&
      (status === APP_CONFIG.ACCOUNT_STATUS.ACTIVE ||
       status === APP_CONFIG.ACCOUNT_STATUS.INACTIVE)
    ) {
      const desiredEmployeeStatus = status === APP_CONFIG.ACCOUNT_STATUS.ACTIVE
        ? "ACTIVE"
        : "INACTIVE";

      if (previousEmployeeStatus !== desiredEmployeeStatus) {
        employeeSheet.getRange(employeeRowNumber, employeeMap.Status + 1).setValue(desiredEmployeeStatus);
        employeeSheet.getRange(employeeRowNumber, employeeMap.Updated_At + 1).setValue(new Date());
        employeeStatusChanged = true;
      }
    }

    if (status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
      revokeUserSessionsUnlocked_(target.userId);
    }
  } catch (error) {
    // Best-effort rollback protects against a partial two-sheet write.
    if (target && previousUserStatus) {
      try {
        userSheet.getRange(target.rowNumber, userMap.Status + 1).setValue(previousUserStatus);
      } catch (rollbackUserError) {
        console.error("User status rollback failed: " + rollbackUserError.message);
      }
    }
    if (employeeStatusChanged && employeeSheet && employeeMap && employeeRowNumber) {
      try {
        employeeSheet.getRange(employeeRowNumber, employeeMap.Status + 1).setValue(previousEmployeeStatus);
      } catch (rollbackEmployeeError) {
        console.error("Employee status rollback failed: " + rollbackEmployeeError.message);
      }
    }
    throw error;
  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    currentActor.userId, currentActor.role, "CHANGE_USER_STATUS", "USER",
    target.userId, {
      employeeId: target.employeeId,
      previousStatus: previousUserStatus,
      status: status,
      employeeStatus: employeeRowNumber ? (status === APP_CONFIG.ACCOUNT_STATUS.LOCKED ? previousEmployeeStatus : status) : "NO_LINKED_EMPLOYEE"
    }
  );

  if (employeeStatusChanged) {
    writeAuditLog_(
      currentActor.userId, currentActor.role, "SYNC_EMPLOYEE_STATUS_FROM_ACCOUNT",
      "EMPLOYEE", target.employeeId, {
        previousStatus: previousEmployeeStatus,
        newStatus: status,
        linkedUserId: target.userId
      }
    );
  }

  return {
    ok: true,
    userId: target.userId,
    employeeId: target.employeeId,
    status: status,
    employeeStatus: employeeRowNumber ? (status === APP_CONFIG.ACCOUNT_STATUS.LOCKED ? previousEmployeeStatus : status) : "NO_LINKED_EMPLOYEE",
    employeeSynchronized: employeeStatusChanged
  };
}


/** Developer-only permission toggle for administrator employee editing. */
function setEmployeeEditPermission_(actor, targetUserId, enabled) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let currentActor, target;
  try {
    currentActor = assertActor_(actor);
    if (currentActor.role !== APP_CONFIG.ROLES.DEVELOPER) throw new Error("Only the System Developer can change employee edit permissions.");
    target = getUserById_(targetUserId);
    if (!target) throw new Error("Target account not found.");
    if (target.role !== APP_CONFIG.ROLES.ADMIN) throw new Error("Employee edit permission can only be assigned to Admin accounts.");
    const sheet = getUsersSheet_();
    let map = getHeaderMap_(sheet);
    if (map.Can_Edit_Employees === undefined) {
      const newColumn = sheet.getLastColumn() + 1;
      sheet.getRange(1, newColumn).setValue("Can_Edit_Employees");
      map = getHeaderMap_(sheet);
    }
    requireColumns_(map, ["Can_Edit_Employees", "Updated_At"]);
    const value = enabled === true || String(enabled).toUpperCase() === "TRUE";
    sheet.getRange(target.rowNumber, map.Can_Edit_Employees + 1).setValue(value);
    sheet.getRange(target.rowNumber, map.Updated_At + 1).setValue(new Date());
    target.canEditEmployees = value;
  } finally { lock.releaseLock(); }
  writeAuditLog_(currentActor.userId, currentActor.role, "SET_EMPLOYEE_EDIT_PERMISSION", "USER", target.userId, { enabled: target.canEditEmployees });
  return { ok: true, userId: target.userId, canEditEmployees: target.canEditEmployees };
}
