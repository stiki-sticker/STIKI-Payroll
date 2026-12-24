/**
 * STIKI Payroll - Permanent Firebase Employee Account Deletion
 *
 * Internal bridge-only operations called by the Cloudflare Worker.
 * The browser cannot call these operations directly. The Worker first
 * verifies the developer session and employee state here, deletes the
 * Firebase identity by UID using Google Cloud Workload Identity Federation,
 * then asks this file to scrub the linked records.
 *
 * Employee/User IDs and historical payroll/attendance references are retained
 * as tombstones. Personal profile fields and Firebase credentials are cleared.
 */

function preparePermanentEmployeeDeletion_(body) {
  const sessionUser = requireAuthenticatedUser_(body.sessionToken);
  requireDeveloper_(sessionUser);

  const employeeId = normalizeEmployeeId_(body.employeeId);
  const confirmation = String(body.confirmation || "");
  if (!employeeId) throw new Error("Employee ID is required.");
  if (confirmation !== "DELETE " + employeeId) {
    throw new Error("The typed deletion confirmation does not match.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const actor = requireDeveloper_(sessionUser);
    const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
    const employeeMap = getHeaderMap_(employeeSheet);
    requireColumns_(employeeMap, [
      "Employee_ID", "Email", "Status", "First_Name", "Last_Name",
      "Permanently_Deleted_At"
    ]);

    const employeeValues = employeeSheet.getDataRange().getValues();
    let employeeRowNumber = 0;
    let employeeRow = null;
    for (let i = 1; i < employeeValues.length; i++) {
      if (normalizeEmployeeId_(employeeValues[i][employeeMap.Employee_ID]) !== employeeId) continue;
      if (employeeRowNumber) throw new Error("Duplicate Employee_ID records detected. No deletion was performed.");
      employeeRowNumber = i + 1;
      employeeRow = employeeValues[i];
    }
    if (!employeeRowNumber) throw new Error("Employee record not found.");

    const employeeStatus = normalizeStatus_(employeeRow[employeeMap.Status]);
    if (!["INACTIVE", "ARCHIVED"].includes(employeeStatus)) {
      throw new Error("Only INACTIVE or ARCHIVED employees can be permanently deleted.");
    }

    const userSheet = getUsersSheet_();
    const userMap = getHeaderMap_(userSheet);
    requireColumns_(userMap, [
      "User_ID", "Employee_ID", "Role", "Status", "Firebase_UID",
      "Email", "Google_Email"
    ]);

    const userValues = userSheet.getDataRange().getValues();
    let userRowNumber = 0;
    let userRow = null;
    for (let i = 1; i < userValues.length; i++) {
      if (normalizeEmployeeId_(userValues[i][userMap.Employee_ID]) !== employeeId) continue;
      if (userRowNumber) throw new Error("Multiple user accounts are linked to this employee. No deletion was performed.");
      userRowNumber = i + 1;
      userRow = userValues[i];
    }
    if (!userRowNumber) throw new Error("No linked STIKI user account was found.");
    if (normalizeRole_(userRow[userMap.Role]) !== APP_CONFIG.ROLES.EMPLOYEE) {
      throw new Error("Only linked EMPLOYEE accounts can be permanently deleted.");
    }
    if (normalizeStatus_(userRow[userMap.Status]) !== APP_CONFIG.ACCOUNT_STATUS.INACTIVE) {
      throw new Error("The linked account must be INACTIVE before permanent deletion.");
    }

    const firebaseUid = String(userRow[userMap.Firebase_UID] || "").trim();
    const accountEmail = String(userRow[userMap.Email] || "").trim().toLowerCase();
    const googleEmail = String(userRow[userMap.Google_Email] || "").trim().toLowerCase();
    const employeeEmail = String(employeeRow[employeeMap.Email] || "").trim().toLowerCase();

    // Idempotent success if a prior request completed all Sheet cleanup but
    // the Worker response was lost before reaching the browser.
    if (!firebaseUid && !accountEmail && !googleEmail && !employeeEmail &&
        employeeStatus === "ARCHIVED" &&
        hasPermanentDeletionAudit_(employeeId)) {
      return {
        ok: true,
        alreadyFinalized: true,
        employeeId: employeeId,
        userId: String(userRow[userMap.User_ID] || "").trim(),
        status: "ARCHIVED"
      };
    }

    if (!firebaseUid || !accountEmail || !googleEmail || !employeeEmail) {
      throw new Error("The employee's Firebase identity mapping is incomplete. No deletion was performed.");
    }
    if (accountEmail !== employeeEmail || googleEmail !== employeeEmail) {
      throw new Error("The employee and Firebase account email mapping does not match. No deletion was performed.");
    }

    return {
      ok: true,
      employeeId: employeeId,
      userId: String(userRow[userMap.User_ID] || "").trim(),
      firebaseUid: firebaseUid,
      employeeStatus: employeeStatus,
      accountStatus: APP_CONFIG.ACCOUNT_STATUS.INACTIVE
    };
  } finally {
    lock.releaseLock();
  }
}

function finalizePermanentEmployeeDeletion_(body) {
  const sessionUser = requireAuthenticatedUser_(body.sessionToken);
  const actor = requireDeveloper_(sessionUser);
  const employeeId = normalizeEmployeeId_(body.employeeId);
  const userId = String(body.userId || "").trim();
  const firebaseUid = String(body.firebaseUid || "").trim();

  if (!employeeId || !userId || !firebaseUid) {
    throw new Error("Deletion verification details are incomplete.");
  }
  if (String(body.confirmation || "") !== "DELETE " + employeeId) {
    throw new Error("The typed deletion confirmation does not match.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let emailToRedact = "";
  try {
    requireDeveloper_(sessionUser);

    const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
    const employeeMap = getHeaderMap_(employeeSheet);
    requireColumns_(employeeMap, [
      "Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Email",
      "Mobile", "Department_ID", "Position_ID", "Employment_Type",
      "Hire_Date", "Basic_Salary", "Status", "Updated_At", "Permanently_Deleted_At"
    ]);

    const userSheet = getUsersSheet_();
    const userMap = getHeaderMap_(userSheet);
    requireColumns_(userMap, [
      "User_ID", "Employee_ID", "Role", "Status", "Firebase_UID",
      "Email", "Google_Email", "Password_Hash", "Password_Salt",
      "Email_Verified", "Must_Change_Password", "Failed_Login_Attempts",
      "Locked_Until", "Updated_At"
    ]);

    const employeeValues = employeeSheet.getDataRange().getValues();
    let employeeRowNumber = 0;
    let employeeRow = null;
    for (let i = 1; i < employeeValues.length; i++) {
      if (normalizeEmployeeId_(employeeValues[i][employeeMap.Employee_ID]) !== employeeId) continue;
      if (employeeRowNumber) throw new Error("Duplicate Employee_ID records detected.");
      employeeRowNumber = i + 1;
      employeeRow = employeeValues[i];
    }
    if (!employeeRowNumber) throw new Error("Employee record not found.");

    const userValues = userSheet.getDataRange().getValues();
    let userRowNumber = 0;
    let userRow = null;
    for (let i = 1; i < userValues.length; i++) {
      if (String(userValues[i][userMap.User_ID] || "").trim() !== userId) continue;
      if (userRowNumber) throw new Error("Duplicate User_ID records detected.");
      userRowNumber = i + 1;
      userRow = userValues[i];
    }
    if (!userRowNumber) throw new Error("Linked user tombstone was not found.");
    if (normalizeEmployeeId_(userRow[userMap.Employee_ID]) !== employeeId ||
        normalizeRole_(userRow[userMap.Role]) !== APP_CONFIG.ROLES.EMPLOYEE ||
        normalizeStatus_(userRow[userMap.Status]) !== APP_CONFIG.ACCOUNT_STATUS.INACTIVE ||
        String(userRow[userMap.Firebase_UID] || "").trim() !== firebaseUid) {
      throw new Error("The employee-to-Firebase identity mapping changed. Finalization was stopped.");
    }

    const employeeStatus = normalizeStatus_(employeeRow[employeeMap.Status]);
    if (!["INACTIVE", "ARCHIVED"].includes(employeeStatus)) {
      throw new Error("Employee status changed. Finalization was stopped.");
    }

    emailToRedact = String(userRow[userMap.Email] || employeeRow[employeeMap.Email] || "").trim();
    const now = new Date();

    // Keep stable IDs and historical foreign-key references, but remove
    // personal profile data from the employee record.
    [
      "First_Name", "Middle_Name", "Last_Name", "Email", "Mobile",
      "Department_ID", "Position_ID", "Employment_Type", "Hire_Date",
      "Basic_Salary"
    ].forEach(function(column) {
      employeeSheet.getRange(employeeRowNumber, employeeMap[column] + 1).clearContent();
    });
    employeeSheet.getRange(employeeRowNumber, employeeMap.Status + 1).setValue("ARCHIVED");
    employeeSheet.getRange(employeeRowNumber, employeeMap.Updated_At + 1).setValue(now);
    employeeSheet.getRange(employeeRowNumber, employeeMap.Permanently_Deleted_At + 1).setValue(now);

    // Retain User_ID and Employee_ID as non-personal tombstone identifiers.
    [
      "Google_Email", "Password_Hash", "Password_Salt", "Firebase_UID",
      "Email"
    ].forEach(function(column) {
      userSheet.getRange(userRowNumber, userMap[column] + 1).clearContent();
    });
    userSheet.getRange(userRowNumber, userMap.Email_Verified + 1).setValue(false);
    userSheet.getRange(userRowNumber, userMap.Must_Change_Password + 1).setValue(false);
    userSheet.getRange(userRowNumber, userMap.Failed_Login_Attempts + 1).setValue(0);
    userSheet.getRange(userRowNumber, userMap.Locked_Until + 1).clearContent();
    userSheet.getRange(userRowNumber, userMap.Status + 1).setValue(APP_CONFIG.ACCOUNT_STATUS.INACTIVE);
    userSheet.getRange(userRowNumber, userMap.Updated_At + 1).setValue(now);

    revokeUserSessionsUnlocked_(userId);

    // Existing account-creation audit entries contain the email address.
    // Redact that exact address without removing the historical audit event.
    if (emailToRedact) {
      redactEmailFromAuditLogs_(emailToRedact);
    }

    // We already hold the script lock. Append directly rather than calling
    // writeAuditLog_(), which would attempt to acquire the same lock again.
    appendPermanentDeletionAuditUnlocked_(
      actor.userId,
      employeeId,
      userId
    );
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    employeeId: employeeId,
    userId: userId,
    status: "ARCHIVED",
    firebaseIdentityDeleted: true,
    personalDataCleared: true,
    message: "Firebase identity deleted and linked personal profile data cleared."
  };
}

function redactEmailFromAuditLogs_(email) {
  const target = String(email || "").trim();
  if (!target) return;
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Details"]);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const range = sheet.getRange(2, map.Details + 1, lastRow - 1, 1);
  const values = range.getValues();
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "gi");
  let changed = false;
  for (let i = 0; i < values.length; i++) {
    const original = String(values[i][0] || "");
    const redacted = original.replace(pattern, "[REDACTED]");
    if (redacted !== original) {
      values[i][0] = redacted;
      changed = true;
    }
  }
  if (changed) range.setValues(values);
}


function hasPermanentDeletionAudit_(employeeId) {
  const target = normalizeEmployeeId_(employeeId);
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Action", "Entity_Type", "Entity_ID"]);
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][map.Action] || "").trim() === "PERMANENTLY_DELETE_EMPLOYEE" &&
        String(values[i][map.Entity_Type] || "").trim().toUpperCase() === "EMPLOYEE" &&
        normalizeEmployeeId_(values[i][map.Entity_ID]) === target) {
      return true;
    }
  }
  return false;
}


function appendPermanentDeletionAuditUnlocked_(actorUserId, employeeId, userId) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Log_ID", "Timestamp", "Actor_User_ID", "Actor_Role",
    "Action", "Entity_Type", "Entity_ID", "Details"
  ]);
  const row = new Array(sheet.getLastColumn()).fill("");
  row[map.Log_ID] = Utilities.getUuid();
  row[map.Timestamp] = new Date();
  row[map.Actor_User_ID] = actorUserId || "SYSTEM";
  row[map.Actor_Role] = APP_CONFIG.ROLES.DEVELOPER;
  row[map.Action] = "PERMANENTLY_DELETE_EMPLOYEE";
  row[map.Entity_Type] = "EMPLOYEE";
  row[map.Entity_ID] = employeeId;
  row[map.Details] = JSON.stringify({
    linkedUserId: userId,
    firebaseIdentityDeleted: true,
    personalFieldsCleared: true
  });
  sheet.appendRow(row);
}
