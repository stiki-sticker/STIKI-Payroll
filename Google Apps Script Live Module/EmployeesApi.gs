/**
 * STIKI Payroll - Employee Directory and Onboarding API
 *
 * Access: DEVELOPER and ADMIN only.
 * Employee directory responses deliberately exclude sensitive fields.
 * New employee records are linked to Firebase-backed STIKI accounts.
 */

function handleEmployeeApiAction_(action, body) {
  const authenticatedUser = requireAuthenticatedUser_(body.sessionToken);
  const currentUser = requireAdminOrDeveloper_(authenticatedUser);

  if (action === "listEmployees") {
    // Optional employee history lookup uses the existing approved directory route,
    // so the Cloudflare action allowlist does not need a new entry.
    if (body.employeeHistoryId) {
      return getEmployeeHistory_(body.employeeHistoryId);
    }
    return {
      ok: true,
      employees: listEmployees_(),
      canEditEmployees: currentUser.role === APP_CONFIG.ROLES.DEVELOPER || currentUser.canEditEmployees === true
    };
  }

  if (action === "getEmployeeFormOptions") {
    return getEmployeeFormOptions_();
  }

  if (action === "createEmployee") {
    requireEmployeeEditPermission_(authenticatedUser);
    const actor = buildActorContext_(authenticatedUser);
    return createEmployee_(actor, body.employee || {});
  }

  if (action === "getEmployeeForEdit") {
    requireEmployeeEditPermission_(authenticatedUser);
    return getEmployeeForEdit_(body.employeeId);
  }

  if (action === "updateEmployee") {
    const actor = buildActorContext_(authenticatedUser);
    requireEmployeeEditPermission_(authenticatedUser);
    return updateEmployee_(actor, body.employeeId, body.employee || {});
  }

  if (action === "previewEmployeeRoster") {
    requireEmployeeEditPermission_(authenticatedUser);
    return previewEmployeeRoster_(body.employees || []);
  }

  if (action === "commitEmployeeRoster") {
    requireEmployeeEditPermission_(authenticatedUser);
    const actor = buildActorContext_(authenticatedUser);
    if (body.confirm !== true) throw new Error("Explicit roster import confirmation is required.");
    return commitEmployeeRoster_(actor, body.employees || []);
  }

  throw new Error("Employee action not available.");
}


/** Returns active departments, positions, and supported employment types. */
function getEmployeeFormOptions_() {
  const departments = getEmployeeDepartments_();
  const positions = getEmployeePositions_();

  return {
    ok: true,
    departments: departments,
    positions: positions,
    employmentTypes: ["FULL_TIME", "PART_TIME", "CONTRACTUAL", "CASUAL"],
    employmentCategories: APP_CONFIG.EMPLOYMENT_CATEGORIES.slice()
  };
}


function getEmployeeDepartments_() {
  const sheet = getSheet_(APP_CONFIG.SHEETS.DEPARTMENTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Department_ID", "Department_Name"]);
  const values = sheet.getDataRange().getValues();
  const result = [];

  for (let i = 1; i < values.length; i++) {
    const id = employeeDirectoryText_(values[i][map.Department_ID]);
    const name = employeeDirectoryText_(values[i][map.Department_Name]);
    if (!id || !name) continue;
    if (map.Status !== undefined &&
        normalizeStatus_(values[i][map.Status]) !== "ACTIVE") continue;
    result.push({ departmentId: id, departmentName: name });
  }

  result.sort((a, b) => a.departmentName.localeCompare(b.departmentName, undefined, {sensitivity:"base"}));
  return result;
}


function getEmployeePositions_() {
  const sheet = getSheet_(APP_CONFIG.SHEETS.POSITIONS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Position_ID", "Position_Title", "Department_ID"]);
  const values = sheet.getDataRange().getValues();
  const result = [];

  for (let i = 1; i < values.length; i++) {
    const id = employeeDirectoryText_(values[i][map.Position_ID]);
    const title = employeeDirectoryText_(values[i][map.Position_Title]);
    const departmentId = employeeDirectoryText_(values[i][map.Department_ID]);
    if (!id || !title || !departmentId) continue;
    if (map.Status !== undefined &&
        normalizeStatus_(values[i][map.Status]) !== "ACTIVE") continue;
    result.push({ positionId: id, positionTitle: title, departmentId: departmentId });
  }

  result.sort((a, b) => a.positionTitle.localeCompare(b.positionTitle, undefined, {sensitivity:"base"}));
  return result;
}


/**
 * Creates the employee row, then provisions the linked Firebase account.
 * If provisioning fails before a STIKI account is committed, the employee
 * row is removed so the UI cannot report a completed onboarding.
 */
function createEmployee_(actor, data) {
  // Recheck the current database permission; never trust browser visibility.
  const currentActor = requireEmployeeEditPermission_(actor);

  const employee = {
    firstName: employeeDirectoryText_(data.firstName),
    middleName: employeeDirectoryText_(data.middleName),
    lastName: employeeDirectoryText_(data.lastName),
    email: employeeDirectoryText_(data.email).toLowerCase(),
    mobile: employeeDirectoryText_(data.mobile),
    departmentId: employeeDirectoryText_(data.departmentId),
    positionId: employeeDirectoryText_(data.positionId),
    employmentType: employeeDirectoryText_(data.employmentType).toUpperCase(),
    employmentCategory: employeeDirectoryText_(data.employmentCategory).toUpperCase(),
    hireDate: employeeDirectoryText_(data.hireDate),
    basicSalary: data.basicSalary === "" || data.basicSalary === null || data.basicSalary === undefined
      ? "" : Number(data.basicSalary)
  };

  if (!employee.firstName || !employee.lastName) {
    throw new Error("First name and last name are required.");
  }
  if (employee.firstName.length > 100 || employee.middleName.length > 100 || employee.lastName.length > 100) {
    throw new Error("Name fields must be 100 characters or fewer.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(employee.email) || employee.email.length > 254) {
    throw new Error("Enter a valid employee email address.");
  }
  if (!employee.departmentId || !employee.positionId) {
    throw new Error("Select a department and position.");
  }
  if (!["FULL_TIME", "PART_TIME", "CONTRACTUAL", "CASUAL"].includes(employee.employmentType)) {
    throw new Error("Select a valid employment type.");
  }
  if (employee.employmentCategory &&
      !APP_CONFIG.EMPLOYMENT_CATEGORIES.includes(employee.employmentCategory)) {
    throw new Error("Select a valid employment category.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(employee.hireDate) ||
      isNaN(new Date(employee.hireDate + "T00:00:00").getTime())) {
    throw new Error("Enter a valid hire date.");
  }
  if (employee.basicSalary !== "" &&
      (!Number.isFinite(employee.basicSalary) || employee.basicSalary < 0)) {
    throw new Error("Basic salary must be a valid non-negative amount.");
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Email",
    "Mobile", "Department_ID", "Position_ID", "Employment_Type",
    "Hire_Date", "Basic_Salary", "Status", "Created_At", "Updated_At",
    "Employment_Category", "Last_Working_Day"
  ]);

  let employeeId = "";
  let employeeRow = 0;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    // Recheck inside the write lock so a revoked permission cannot race onboarding.
    requireEmployeeEditPermission_(actor);
    validateEmployeeDepartmentPosition_(employee.departmentId, employee.positionId);

    const existing = sheet.getDataRange().getValues();
    for (let i = 1; i < existing.length; i++) {
      const existingEmail = employeeDirectoryText_(existing[i][map.Email]).toLowerCase();
      if (existingEmail && existingEmail === employee.email) {
        throw new Error("An employee record already uses this email address.");
      }
    }

    employeeId = getNextEmployeeIdUnlocked_();
    const row = new Array(sheet.getLastColumn()).fill("");
    row[map.Employee_ID] = employeeId;
    row[map.First_Name] = employee.firstName;
    row[map.Middle_Name] = employee.middleName;
    row[map.Last_Name] = employee.lastName;
    row[map.Email] = employee.email;
    row[map.Mobile] = employee.mobile;
    row[map.Department_ID] = employee.departmentId;
    row[map.Position_ID] = employee.positionId;
    row[map.Employment_Type] = employee.employmentType;
    row[map.Employment_Category] = employee.employmentCategory;
    row[map.Last_Working_Day] = "";
    if (map.Employment_Details_Status !== undefined) row[map.Employment_Details_Status] = "VERIFIED";
    row[map.Hire_Date] = new Date(employee.hireDate + "T00:00:00");
    row[map.Basic_Salary] = employee.basicSalary;
    row[map.Status] = APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
    row[map.Created_At] = new Date();
    row[map.Updated_At] = new Date();
    sheet.appendRow(row);
    employeeRow = sheet.getLastRow();
  } finally {
    lock.releaseLock();
  }

  let account;
  try {
    account = createFirebaseLinkedUserAccount_(actor, {
      employeeId: employeeId,
      role: APP_CONFIG.ROLES.EMPLOYEE
    });
  } catch (error) {
    // The account creator can report an audit-log error after its user row
    // was committed. Keep the employee row if that linked account exists.
    let linkedAccount = null;
    try { linkedAccount = getUserByEmployeeId_(employeeId); } catch (lookupError) {}
    if (!linkedAccount) {
      const rollbackLock = LockService.getScriptLock();
      rollbackLock.waitLock(10000);
      try {
        const latestMap = getHeaderMap_(sheet);
        const lastRow = sheet.getLastRow();
        if (lastRow >= 2) {
          const ids = sheet.getRange(2, latestMap.Employee_ID + 1, lastRow - 1, 1).getDisplayValues();
          for (let i = ids.length - 1; i >= 0; i--) {
            if (String(ids[i][0] || "").trim() === employeeId) {
              sheet.deleteRow(i + 2);
              break;
            }
          }
        }
      } finally {
        rollbackLock.releaseLock();
      }
      throw error;
    }
    account = {
      ok: true,
      userId: linkedAccount.userId,
      employeeId: employeeId,
      email: employee.email,
      emailVerificationSent: true,
      passwordSetupEmailSent: true,
      status: linkedAccount.status
    };
  }

  let auditLogged = true;
  let auditWarning = "";
  try {
    writeAuditLog_(
      currentActor.userId,
      currentActor.role,
      "CREATE_EMPLOYEE",
      "EMPLOYEE",
      employeeId,
      { departmentId: employee.departmentId, positionId: employee.positionId, userId: account.userId }
    );
  } catch (auditError) {
    auditLogged = false;
    auditWarning = "Employee and linked account were created, but the audit log could not be confirmed: " + auditError.message;
    console.error(auditWarning);
  }

  return {
    ok: true,
    employeeId: employeeId,
    userId: account.userId,
    email: employee.email,
    status: APP_CONFIG.ACCOUNT_STATUS.ACTIVE,
    emailVerificationSent: account.emailVerificationSent === true,
    passwordSetupEmailSent: account.passwordSetupEmailSent === true,
    brandedInvitationEmailSent: account.brandedInvitationEmailSent === true,
    auditLogged: auditLogged,
    auditWarning: auditWarning
  };
}


/** Must be called while holding the script lock. */
function getNextEmployeeIdUnlocked_() {
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID"]);
  const lastRow = sheet.getLastRow();
  let maxNumber = 0;

  if (lastRow >= 2) {
    const ids = sheet.getRange(2, map.Employee_ID + 1, lastRow - 1, 1).getDisplayValues();
    ids.forEach(row => {
      const match = String(row[0] || "").trim().match(/^EMP-(\d+)$/i);
      if (match) {
        const value = Number(match[1]);
        if (Number.isSafeInteger(value) && value > maxNumber) maxNumber = value;
      }
    });
  }

  const next = maxNumber + 1;
  if (!Number.isSafeInteger(next)) throw new Error("Unable to generate the next Employee ID.");
  return "EMP-" + String(next).padStart(3, "0");
}


function validateEmployeeDepartmentPosition_(departmentId, positionId) {
  const departments = getEmployeeDepartments_();
  const positions = getEmployeePositions_();
  if (!departments.some(item => item.departmentId === departmentId)) {
    throw new Error("The selected department is unavailable or inactive.");
  }
  if (!positions.some(item =>
      item.positionId === positionId && item.departmentId === departmentId)) {
    throw new Error("The selected position does not belong to that department or is inactive.");
  }
}


/** Reads approved employee directory fields only. */
function listEmployees_() {
  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const departmentSheet = getSheet_(APP_CONFIG.SHEETS.DEPARTMENTS);
  const positionSheet = getSheet_(APP_CONFIG.SHEETS.POSITIONS);
  const employeeMap = getHeaderMap_(employeeSheet);
  const departmentMap = getHeaderMap_(departmentSheet);
  const positionMap = getHeaderMap_(positionSheet);

  requireColumns_(employeeMap, [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name",
    "Department_ID", "Position_ID", "Employment_Type", "Hire_Date", "Status", "Permanently_Deleted_At"
  ]);
  requireColumns_(departmentMap, ["Department_ID", "Department_Name"]);
  requireColumns_(positionMap, ["Position_ID", "Position_Title"]);

  const departments = buildEmployeeLookup_(departmentSheet, departmentMap, "Department_ID", "Department_Name");
  const positions = buildEmployeeLookup_(positionSheet, positionMap, "Position_ID", "Position_Title");
  const values = employeeSheet.getDataRange().getValues();
  const employees = [];
  const seenIds = {};

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const employeeId = normalizeEmployeeId_(row[employeeMap.Employee_ID]);
    if (!employeeId) continue;
    if (seenIds[employeeId]) throw new Error("Duplicate Employee_ID detected: " + employeeId);
    seenIds[employeeId] = true;

    const firstName = employeeDirectoryText_(row[employeeMap.First_Name]);
    const middleName = employeeDirectoryText_(row[employeeMap.Middle_Name]);
    const lastName = employeeDirectoryText_(row[employeeMap.Last_Name]);
    const departmentId = employeeDirectoryText_(row[employeeMap.Department_ID]);
    const positionId = employeeDirectoryText_(row[employeeMap.Position_ID]);

    employees.push({
      employeeId: employeeId,
      firstName: firstName,
      middleName: middleName,
      lastName: lastName,
      fullName: [firstName, middleName, lastName].filter(Boolean).join(" "),
      departmentId: departmentId,
      departmentName: departments[departmentId] || "",
      positionId: positionId,
      positionTitle: positions[positionId] || "",
      employmentType: employeeDirectoryText_(row[employeeMap.Employment_Type]),
      employmentCategory: employeeMap.Employment_Category !== undefined
        ? employeeDirectoryText_(row[employeeMap.Employment_Category]) : "",
      employmentDetailsStatus: employeeMap.Employment_Details_Status !== undefined
        ? employeeDirectoryText_(row[employeeMap.Employment_Details_Status])
        : (employeeDirectoryText_(row[employeeMap.Employment_Type]) && employeeDirectoryDate_(row[employeeMap.Hire_Date]) ? "VERIFIED" : "PENDING_VERIFICATION"),
      hireDate: employeeDirectoryDate_(row[employeeMap.Hire_Date]),
      lastWorkingDay: employeeMap.Last_Working_Day !== undefined
        ? employeeDirectoryDate_(row[employeeMap.Last_Working_Day]) : "",
      status: row[employeeMap.Permanently_Deleted_At] ? "PERMANENTLY_DELETED" : normalizeStatus_(row[employeeMap.Status])
    });
  }

  employees.sort((a, b) => {
    const byLast = a.lastName.localeCompare(b.lastName, undefined, {sensitivity:"base"});
    return byLast || a.firstName.localeCompare(b.firstName, undefined, {sensitivity:"base"});
  });
  return employees;
}


function buildEmployeeLookup_(sheet, headerMap, idColumn, nameColumn) {
  const values = sheet.getDataRange().getValues();
  const lookup = {};
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][headerMap[idColumn]] || "").trim();
    const name = String(values[i][headerMap[nameColumn]] || "").trim();
    if (!id) continue;
    if (Object.prototype.hasOwnProperty.call(lookup, id)) {
      throw new Error("Duplicate " + idColumn + " detected: " + id);
    }
    lookup[id] = name;
  }
  return lookup;
}


function employeeDirectoryText_(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}


function employeeDirectoryDate_(value) {
  if (!value) return "";
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
  }
  return String(value).trim();
}



/**
 * Employee lifecycle transitions. Records are never deleted.
 * ACTIVE -> INACTIVE -> ARCHIVED; restore returns ARCHIVED to INACTIVE.
 */
function updateEmployeeLifecycle_(actor, employeeId, action) {
  const id = normalizeEmployeeId_(employeeId);
  const command = employeeDirectoryText_(action).toUpperCase();
  if (!id) throw new Error("Employee ID is required.");
  if (!["DEACTIVATE", "REACTIVATE", "ARCHIVE", "RESTORE"].includes(command)) {
    throw new Error("Invalid employee lifecycle action.");
  }

  const transitions = {
    DEACTIVATE: { from: "ACTIVE", to: "INACTIVE", audit: "DEACTIVATE_EMPLOYEE" },
    REACTIVATE: { from: "INACTIVE", to: "ACTIVE", audit: "REACTIVATE_EMPLOYEE" },
    ARCHIVE: { from: "INACTIVE", to: "ARCHIVED", audit: "ARCHIVE_EMPLOYEE" },
    RESTORE: { from: "ARCHIVED", to: "INACTIVE", audit: "RESTORE_EMPLOYEE" }
  };
  const transition = transitions[command];

  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);
  requireColumns_(employeeMap, ["Employee_ID", "Status", "Updated_At", "Permanently_Deleted_At"]);

  const userSheet = getUsersSheet_();
  const userMap = getHeaderMap_(userSheet);
  requireColumns_(userMap, ["User_ID", "Employee_ID", "Role", "Status", "Updated_At"]);

  const lock = LockService.getScriptLock();
  let linkedAccount = null;
  let previousEmployeeStatus = "";
  let previousAccountStatus = "";
  let previousEmployeeUpdatedAt = null;
  let previousAccountUpdatedAt = null;
  let employeeRowNumber = 0;
  let accountRowNumber = 0;
  let employeeWritten = false;
  let accountWritten = false;
  let sessionRevocationWarning = "";
  let desiredAccountStatus = transition.to === "ACTIVE"
    ? APP_CONFIG.ACCOUNT_STATUS.ACTIVE
    : APP_CONFIG.ACCOUNT_STATUS.INACTIVE;

  lock.waitLock(10000);
  try {
    // Validate permissions and read both records under the same lock. This
    // prevents User Management and Employee Management from racing each other.
    const authorizedActor = requireEmployeeEditPermission_(actor);
    actor = { userId: authorizedActor.userId, role: authorizedActor.role };

    const employeeValues = employeeSheet.getDataRange().getValues();
    for (let i = 1; i < employeeValues.length; i++) {
      if (normalizeEmployeeId_(employeeValues[i][employeeMap.Employee_ID]) !== id) continue;
      if (employeeRowNumber) throw new Error("Duplicate Employee_ID detected.");
      employeeRowNumber = i + 1;
      if (employeeValues[i][employeeMap.Permanently_Deleted_At]) {
        throw new Error("This employee was permanently deleted and cannot be restored or changed.");
      }
      previousEmployeeStatus = normalizeStatus_(employeeValues[i][employeeMap.Status]);
      previousEmployeeUpdatedAt = employeeValues[i][employeeMap.Updated_At];
    }
    if (!employeeRowNumber) throw new Error("Employee record not found.");

    if (previousEmployeeStatus !== transition.from) {
      if (command === "ARCHIVE" && previousEmployeeStatus === "ACTIVE") {
        throw new Error("An employee must be INACTIVE before they can be archived.");
      }
      throw new Error("This action requires employee status " + transition.from +
        ". Current status: " + previousEmployeeStatus + ".");
    }

    linkedAccount = getUserByEmployeeId_(id);
    if (linkedAccount) {
      if (linkedAccount.role !== APP_CONFIG.ROLES.EMPLOYEE) {
        throw new Error("The linked account is not an employee account. Resolve the account role before changing employee status.");
      }
      accountRowNumber = linkedAccount.rowNumber;
      previousAccountStatus = linkedAccount.status;
      previousAccountUpdatedAt = userSheet.getRange(accountRowNumber, userMap.Updated_At + 1).getValue();
    }

    // IMPORTANT: Do not call setUserStatus_ here. That helper also changes
    // the employee row, which caused the old lifecycle flow to change ACTIVE
    // to INACTIVE and then incorrectly reject its own status check.
    // Both records are now written together under this one script lock.
    try {
      if (linkedAccount && previousAccountStatus !== desiredAccountStatus) {
        userSheet.getRange(accountRowNumber, userMap.Status + 1).setValue(desiredAccountStatus);
        accountWritten = true;
        userSheet.getRange(accountRowNumber, userMap.Updated_At + 1).setValue(new Date());
      }

      employeeSheet.getRange(employeeRowNumber, employeeMap.Status + 1).setValue(transition.to);
      employeeWritten = true;
      employeeSheet.getRange(employeeRowNumber, employeeMap.Updated_At + 1).setValue(new Date());

      // Persist audit evidence before releasing the lock. If audit append
      // fails, both status columns are restored below.
      appendAuditLogLocked_(actor.userId, actor.role, transition.audit, "EMPLOYEE", id, {
        previousStatus: transition.from,
        newStatus: transition.to,
        linkedUserId: linkedAccount ? linkedAccount.userId : ""
      });
    } catch (writeError) {
      // Best-effort rollback keeps the two status columns aligned if a sheet
      // write or session revocation fails partway through the operation.
      if (employeeWritten) {
        try {
          employeeSheet.getRange(employeeRowNumber, employeeMap.Status + 1).setValue(previousEmployeeStatus);
          employeeSheet.getRange(employeeRowNumber, employeeMap.Updated_At + 1).setValue(previousEmployeeUpdatedAt);
        } catch (rollbackEmployeeError) {
          console.error("Employee lifecycle rollback failed: " + rollbackEmployeeError.message);
        }
      }
      if (accountWritten) {
        try {
          userSheet.getRange(accountRowNumber, userMap.Status + 1).setValue(previousAccountStatus);
          userSheet.getRange(accountRowNumber, userMap.Updated_At + 1).setValue(previousAccountUpdatedAt);
        } catch (rollbackAccountError) {
          console.error("Employee account lifecycle rollback failed: " + rollbackAccountError.message);
        }
      }
      throw writeError;
    }

    // Session revocation is attempted after the audited status change. A
    // revocation failure must not roll back an already-audited status change.
    if (linkedAccount && desiredAccountStatus !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
      try {
        revokeUserSessionsUnlocked_(linkedAccount.userId);
      } catch (sessionError) {
        sessionRevocationWarning = "Employee status was updated, but active sessions could not be fully revoked: " + sessionError.message;
        console.error(sessionRevocationWarning);
      }
    }
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    employeeId: id,
    userId: linkedAccount ? linkedAccount.userId : "",
    status: transition.to,
    accountStatus: linkedAccount ? desiredAccountStatus : "NO_LINKED_ACCOUNT",
    sessionRevocationWarning: sessionRevocationWarning,
    message: sessionRevocationWarning || "Employee and linked account status updated successfully."
  };
}


/** Updates an existing employee record; permission is rechecked on the server. */
function updateEmployee_(actor, employeeId, data) {
  const currentActor = requireEmployeeEditPermission_(actor);
  actor = { userId: currentActor.userId, role: currentActor.role };
  if (data && data.lifecycleAction) {
    return updateEmployeeLifecycle_(currentActor, employeeId, data.lifecycleAction);
  }

  const id = normalizeEmployeeId_(employeeId);
  if (!id) throw new Error("Employee ID is required.");
  const employee = {
    firstName: employeeDirectoryText_(data.firstName),
    middleName: employeeDirectoryText_(data.middleName),
    lastName: employeeDirectoryText_(data.lastName),
    email: employeeDirectoryText_(data.email).toLowerCase(),
    mobile: employeeDirectoryText_(data.mobile),
    departmentId: employeeDirectoryText_(data.departmentId),
    positionId: employeeDirectoryText_(data.positionId),
    employmentType: employeeDirectoryText_(data.employmentType).toUpperCase(),
    hireDate: employeeDirectoryText_(data.hireDate),
    basicSalary: data.basicSalary === "" || data.basicSalary == null ? "" : Number(data.basicSalary),
    status: employeeDirectoryText_(data.status).toUpperCase(),
    employmentCategory: employeeDirectoryText_(data.employmentCategory).toUpperCase(),
    lastWorkingDay: employeeDirectoryText_(data.lastWorkingDay)
  };

  if (!employee.firstName || !employee.lastName) throw new Error("First name and last name are required.");
  if ([employee.firstName, employee.middleName, employee.lastName].some(v => v.length > 100)) {
    throw new Error("Name fields must be 100 characters or fewer.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(employee.email) || employee.email.length > 254) {
    throw new Error("Enter a valid employee email address.");
  }
  if (!employee.departmentId || !employee.positionId) throw new Error("Select a department and position.");
  if (!["FULL_TIME", "PART_TIME", "CONTRACTUAL", "CASUAL"].includes(employee.employmentType)) {
    throw new Error("Select a valid employment type.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(employee.hireDate) ||
      !employeeRosterIsValidDate_(employee.hireDate)) throw new Error("Enter a valid hire date.");
  if (employee.basicSalary !== "" &&
      (!Number.isFinite(employee.basicSalary) || employee.basicSalary < 0)) {
    throw new Error("Basic salary must be a valid non-negative amount.");
  }
  if (!["ACTIVE", "INACTIVE"].includes(employee.status)) throw new Error("Select a valid employee status.");
  if (employee.employmentCategory &&
      !APP_CONFIG.EMPLOYMENT_CATEGORIES.includes(employee.employmentCategory)) {
    throw new Error("Select a valid employment category.");
  }
  if (employee.lastWorkingDay && !employeeRosterIsValidDate_(employee.lastWorkingDay)) {
    throw new Error("Enter a valid last working day.");
  }
  if (employee.status === "ACTIVE" && employee.lastWorkingDay) {
    throw new Error("An active employee cannot have a last working day.");
  }
  if (employee.lastWorkingDay && employee.lastWorkingDay < employee.hireDate) {
    throw new Error("Last working day cannot be earlier than the hire date.");
  }

  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);
  requireColumns_(employeeMap, [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Email", "Mobile",
    "Department_ID", "Position_ID", "Employment_Type", "Hire_Date", "Basic_Salary",
    "Status", "Updated_At", "Permanently_Deleted_At"
  ]);

  const userSheet = getUsersSheet_();
  const userMap = getHeaderMap_(userSheet);
  requireColumns_(userMap, ["User_ID", "Employee_ID", "Role", "Status", "Updated_At"]);

  const lock = LockService.getScriptLock();
  let employeeRowNumber = 0;
  let employeeSnapshot = null;
  let linkedAccount = null;
  let accountSnapshot = null;
  let accountRowNumber = 0;
  let sessionRevocationWarning = "";
  let previousStatus = "";
  let shouldRevokeSessions = false;

  lock.waitLock(15000);
  try {
    const authorizedActor = requireEmployeeEditPermission_(actor);
    validateEmployeeDepartmentPosition_(employee.departmentId, employee.positionId);

    const values = employeeSheet.getDataRange().getValues();
    let originalEmail = "";
    for (let i = 1; i < values.length; i++) {
      const existingId = normalizeEmployeeId_(values[i][employeeMap.Employee_ID]);
      const existingEmail = employeeDirectoryText_(values[i][employeeMap.Email]).toLowerCase();
      if (existingId === id) {
        if (employeeRowNumber) throw new Error("Duplicate Employee_ID detected.");
        if (values[i][employeeMap.Permanently_Deleted_At]) {
          throw new Error("This employee was permanently deleted and cannot be edited or restored.");
        }
        employeeRowNumber = i + 1;
        employeeSnapshot = values[i].slice();
        originalEmail = existingEmail;
        previousStatus = normalizeStatus_(values[i][employeeMap.Status]);
      } else if (existingEmail && existingEmail === employee.email) {
        throw new Error("Another employee record already uses this email address.");
      }
    }
    if (!employeeRowNumber) throw new Error("Employee record not found.");
    if (originalEmail && originalEmail !== employee.email && getUserByEmployeeId_(id)) {
      throw new Error("This employee email is linked to a sign-in account. Update the Firebase account email workflow before changing it here.");
    }
    if (previousStatus !== employee.status &&
        !((previousStatus === "ACTIVE" && employee.status === "INACTIVE") ||
          (previousStatus === "INACTIVE" && employee.status === "ACTIVE"))) {
      throw new Error("Archived employees must be restored before changing their status.");
    }

    linkedAccount = getUserByEmployeeId_(id);
    if (linkedAccount) {
      if (linkedAccount.role !== APP_CONFIG.ROLES.EMPLOYEE) {
        throw new Error("The linked account is not an employee account. Resolve the account role before changing employee status.");
      }
      accountRowNumber = linkedAccount.rowNumber;
      accountSnapshot = userSheet.getRange(accountRowNumber, 1, 1, userSheet.getLastColumn()).getValues()[0];
    }

    const setEmployee = (column, value) => {
      if (employeeMap[column] !== undefined) {
        employeeSheet.getRange(employeeRowNumber, employeeMap[column] + 1).setValue(value);
      }
    };
    const now = new Date();
    setEmployee("First_Name", employee.firstName);
    setEmployee("Middle_Name", employee.middleName);
    setEmployee("Last_Name", employee.lastName);
    setEmployee("Email", employee.email);
    setEmployee("Mobile", employee.mobile);
    setEmployee("Department_ID", employee.departmentId);
    setEmployee("Position_ID", employee.positionId);
    setEmployee("Employment_Type", employee.employmentType);
    setEmployee("Hire_Date", new Date(employee.hireDate + "T00:00:00"));
    setEmployee("Basic_Salary", employee.basicSalary);
    setEmployee("Status", employee.status);
    setEmployee("Updated_At", now);
    setEmployee("Employment_Category", employee.employmentCategory);
    setEmployee("Last_Working_Day", employee.lastWorkingDay
      ? new Date(employee.lastWorkingDay + "T00:00:00") : "");
    setEmployee("Employment_Details_Status", "VERIFIED");

    if (linkedAccount) {
      const accountStatus = employee.status === "ACTIVE"
        ? APP_CONFIG.ACCOUNT_STATUS.ACTIVE : APP_CONFIG.ACCOUNT_STATUS.INACTIVE;
      const existingAccountStatus = normalizeStatus_(linkedAccount.status);
      if (existingAccountStatus !== accountStatus) {
        userSheet.getRange(accountRowNumber, userMap.Status + 1).setValue(accountStatus);
        userSheet.getRange(accountRowNumber, userMap.Updated_At + 1).setValue(now);
        shouldRevokeSessions = accountStatus !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
      }
      if (previousStatus !== employee.status && employee.status !== "ACTIVE") {
        shouldRevokeSessions = true;
      }
    }

    appendAuditLogLocked_(authorizedActor.userId, authorizedActor.role,
      "UPDATE_EMPLOYEE", "EMPLOYEE", id, {
        previousStatus: previousStatus,
        newStatus: employee.status,
        departmentId: employee.departmentId,
        positionId: employee.positionId
      });

    // Revoke sessions while still holding ScriptLock. Failure is a warning,
    // not a reason to undo an already-audited employee/account status change.
    if (linkedAccount && shouldRevokeSessions) {
      try {
        revokeUserSessionsUnlocked_(linkedAccount.userId);
      } catch (sessionError) {
        sessionRevocationWarning = "Employee status was updated, but active sessions could not be fully revoked: " + sessionError.message;
        console.error(sessionRevocationWarning);
      }
    }
  } catch (error) {
    let rollbackFailed = false;
    if (employeeSnapshot && employeeRowNumber) {
      try {
        employeeSheet.getRange(employeeRowNumber, 1, 1, employeeSnapshot.length).setValues([employeeSnapshot]);
      } catch (rollbackError) {
        rollbackFailed = true;
        console.error("Employee profile rollback failed: " + rollbackError.message);
      }
    }
    if (accountSnapshot && accountRowNumber) {
      try {
        userSheet.getRange(accountRowNumber, 1, 1, accountSnapshot.length).setValues([accountSnapshot]);
      } catch (rollbackError) {
        rollbackFailed = true;
        console.error("Employee account rollback failed: " + rollbackError.message);
      }
    }
    if (rollbackFailed) {
      throw new Error(error.message + " Employee/account rollback also failed; administrator reconciliation is required.");
    }
    throw error;
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    employeeId: id,
    status: employee.status,
    accountStatus: linkedAccount
      ? (employee.status === "ACTIVE" ? APP_CONFIG.ACCOUNT_STATUS.ACTIVE : APP_CONFIG.ACCOUNT_STATUS.INACTIVE)
      : "NO_LINKED_ACCOUNT",
    sessionRevocationWarning: sessionRevocationWarning,
    message: sessionRevocationWarning || "Employee record updated successfully."
  };
}

/** Returns edit-form fields only after the edit permission has been verified. */
function getEmployeeForEdit_(employeeId) {
  const id = normalizeEmployeeId_(employeeId);
  if (!id) throw new Error("Employee ID is required.");
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID","First_Name","Middle_Name","Last_Name","Email","Mobile","Department_ID","Position_ID","Employment_Type","Hire_Date","Basic_Salary","Status","Permanently_Deleted_At"]);
  const values = sheet.getDataRange().getValues();
  let found = null;
  for (let i=1;i<values.length;i++) if (normalizeEmployeeId_(values[i][map.Employee_ID])===id) {
    if (found) throw new Error("Duplicate Employee_ID detected.");
    const row=values[i];
    if (row[map.Permanently_Deleted_At]) {
      throw new Error("This employee was permanently deleted and cannot be edited or restored.");
    }
    found={employeeId:id,firstName:employeeDirectoryText_(row[map.First_Name]),middleName:employeeDirectoryText_(row[map.Middle_Name]),lastName:employeeDirectoryText_(row[map.Last_Name]),email:employeeDirectoryText_(row[map.Email]),mobile:employeeDirectoryText_(row[map.Mobile]),departmentId:employeeDirectoryText_(row[map.Department_ID]),positionId:employeeDirectoryText_(row[map.Position_ID]),employmentType:employeeDirectoryText_(row[map.Employment_Type]),employmentCategory:map.Employment_Category !== undefined ? employeeDirectoryText_(row[map.Employment_Category]) : "",hireDate:employeeDirectoryDate_(row[map.Hire_Date]),lastWorkingDay:map.Last_Working_Day !== undefined ? employeeDirectoryDate_(row[map.Last_Working_Day]) : "",basicSalary:row[map.Basic_Salary] === "" ? "" : row[map.Basic_Salary],status:normalizeStatus_(row[map.Status])};
  }
  if (!found) throw new Error("Employee record not found.");
  return {ok:true,employee:found};
}


/**
 * Returns recorded audit events for one employee.
 * Access is limited by handleEmployeeApiAction_ to Admin/Developer accounts.
 * The result deliberately excludes raw audit details and payroll-sensitive data.
 */
function getEmployeeHistory_(employeeId) {
  const id = normalizeEmployeeId_(employeeId);
  if (!id) throw new Error("Employee ID is required.");

  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);
  requireColumns_(employeeMap, ["Employee_ID"]);
  const employeeValues = employeeSheet.getDataRange().getDisplayValues();
  let employeeExists = false;
  for (let i = 1; i < employeeValues.length; i++) {
    if (normalizeEmployeeId_(employeeValues[i][employeeMap.Employee_ID]) === id) {
      if (employeeExists) throw new Error("Duplicate Employee_ID detected.");
      employeeExists = true;
    }
  }
  if (!employeeExists) throw new Error("Employee record not found.");

  const auditSheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const auditMap = getHeaderMap_(auditSheet);
  requireColumns_(auditMap, [
    "Timestamp", "Actor_User_ID", "Actor_Role", "Action",
    "Entity_Type", "Entity_ID", "Details"
  ]);

  const values = auditSheet.getDataRange().getValues();
  const events = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (String(row[auditMap.Entity_Type] || "").trim().toUpperCase() !== "EMPLOYEE") continue;
    if (normalizeEmployeeId_(row[auditMap.Entity_ID]) !== id) continue;

    const rawTimestamp = row[auditMap.Timestamp];
    const date = rawTimestamp instanceof Date ? rawTimestamp : new Date(rawTimestamp);
    const timestamp = !isNaN(date.getTime())
      ? Utilities.formatDate(date, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd HH:mm:ss")
      : String(rawTimestamp || "");

    let details = {};
    try {
      const parsed = JSON.parse(String(row[auditMap.Details] || "{}"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) details = parsed;
    } catch (error) {}

    const summary = [];
    if (details.previousStatus || details.newStatus) {
      summary.push("Status: " + String(details.previousStatus || "—") +
        " → " + String(details.newStatus || "—"));
    }
    if (details.departmentId) summary.push("Department ID: " + String(details.departmentId));
    if (details.positionId) summary.push("Position ID: " + String(details.positionId));

    events.push({
      timestamp: timestamp,
      sortTime: !isNaN(date.getTime()) ? date.getTime() : 0,
      action: String(row[auditMap.Action] || "UNKNOWN_ACTION"),
      actorUserId: String(row[auditMap.Actor_User_ID] || "SYSTEM"),
      actorRole: String(row[auditMap.Actor_Role] || "SYSTEM"),
      summary: summary.join(" · ") || "No additional details recorded."
    });
  }

  events.sort((a, b) => b.sortTime - a.sortTime);
  const history = events.slice(0, 100).map(event => ({
    timestamp: event.timestamp,
    action: event.action,
    actorUserId: event.actorUserId,
    actorRole: event.actorRole,
    summary: event.summary
  }));

  return { ok: true, employeeId: id, history: history, total: events.length };
}


/**
 * Employee-only roster import. This pathway NEVER creates Firebase/STIKI
 * accounts, sends invitations, or creates biometric mappings.
 */
function employeeRosterIsValidDate_(value) {
  const text = employeeDirectoryText_(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(text + "T00:00:00");
  return !isNaN(date.getTime()) &&
    Utilities.formatDate(date, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd") === text;
}

function normalizeEmployeeRosterRow_(source, index) {
  const row = source && typeof source === "object" ? source : {};
  const employee = {
    employeeId: normalizeEmployeeId_(row.employeeId),
    firstName: employeeDirectoryText_(row.firstName),
    middleName: employeeDirectoryText_(row.middleName),
    lastName: employeeDirectoryText_(row.lastName),
    email: employeeDirectoryText_(row.email).toLowerCase(),
    mobile: employeeDirectoryText_(row.mobile),
    departmentId: employeeDirectoryText_(row.departmentId),
    positionId: employeeDirectoryText_(row.positionId),
    employmentType: employeeDirectoryText_(row.employmentType).toUpperCase(),
    employmentCategory: employeeDirectoryText_(row.employmentCategory).toUpperCase(),
    hireDate: employeeDirectoryText_(row.hireDate),
    lastWorkingDay: employeeDirectoryText_(row.lastWorkingDay),
    basicSalary: row.basicSalary === "" || row.basicSalary == null ? "" : Number(row.basicSalary),
    status: employeeDirectoryText_(row.status || "ACTIVE").toUpperCase(),
    employmentDetailsStatus: ""
  };
  employee.employmentDetailsStatus = employee.employmentType && employee.hireDate ? "VERIFIED" : "PENDING_VERIFICATION";
  const errors = [];
  if (!/^EMP-\d{3,}$/i.test(employee.employeeId)) errors.push("A valid explicit Employee ID is required.");
  if (!employee.firstName || !employee.lastName) errors.push("First and last names are required.");
  if ([employee.firstName, employee.middleName, employee.lastName].some(v => v.length > 100)) errors.push("Name fields must be 100 characters or fewer.");
  if (!employee.departmentId || !employee.positionId) errors.push("Department and position are required.");
  if (employee.email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(employee.email) || employee.email.length > 254)) errors.push("Email is invalid.");
  if (employee.employmentType && !["FULL_TIME","PART_TIME","CONTRACTUAL","CASUAL"].includes(employee.employmentType)) errors.push("Employment type is invalid.");
  if (employee.employmentCategory && !APP_CONFIG.EMPLOYMENT_CATEGORIES.includes(employee.employmentCategory)) errors.push("Employment category is invalid.");
  if (employee.hireDate && !employeeRosterIsValidDate_(employee.hireDate)) errors.push("Hire date is invalid.");
  if (employee.lastWorkingDay && !employeeRosterIsValidDate_(employee.lastWorkingDay)) errors.push("Last working day is invalid.");
  if (employee.basicSalary !== "" && (!Number.isFinite(employee.basicSalary) || employee.basicSalary < 0)) errors.push("Basic salary must be a non-negative number.");
  if (!["ACTIVE","INACTIVE"].includes(employee.status)) errors.push("Status must be ACTIVE or INACTIVE.");
  if (employee.status === "INACTIVE" && !employee.lastWorkingDay) errors.push("An inactive roster entry requires a last working day.");
  if (employee.status === "ACTIVE" && employee.lastWorkingDay) errors.push("An active roster entry cannot have a last working day.");
  if (employee.lastWorkingDay && employee.hireDate && employee.lastWorkingDay < employee.hireDate) errors.push("Last working day cannot be earlier than the hire date.");
  return { rowNumber: index + 1, employee: employee, errors: errors };
}

function previewEmployeeRoster_(input) {
  if (!Array.isArray(input) || !input.length || input.length > 100) {
    throw new Error("Submit between 1 and 100 employee roster rows.");
  }
  const normalized = input.map(normalizeEmployeeRosterRow_);
  const ids = {};
  const emails = {};
  normalized.forEach(item => {
    const id = item.employee.employeeId;
    if (id && ids[id]) item.errors.push("Duplicate Employee ID in this import.");
    if (id) ids[id] = true;
    const email = item.employee.email;
    if (email && emails[email]) item.errors.push("Duplicate email in this import.");
    if (email) emails[email] = true;
  });

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID","Email","Department_ID","Position_ID"]);
  const values = sheet.getDataRange().getValues();
  const existingIds = {};
  const existingEmails = {};
  for (let i=1;i<values.length;i++) {
    const id = normalizeEmployeeId_(values[i][map.Employee_ID]);
    const email = employeeDirectoryText_(values[i][map.Email]).toLowerCase();
    if (id) existingIds[id] = true;
    if (email) existingEmails[email] = true;
  }
  normalized.forEach(item => {
    const e=item.employee;
    if (e.employeeId && existingIds[e.employeeId]) item.errors.push("Employee ID already exists.");
    if (e.email && existingEmails[e.email]) item.errors.push("Email already belongs to an employee.");
    try { validateEmployeeDepartmentPosition_(e.departmentId,e.positionId); }
    catch (error) { item.errors.push(error.message); }
  });

  const valid = normalized.every(item => item.errors.length === 0);
  return {
    ok: true,
    valid: valid,
    total: normalized.length,
    validCount: normalized.filter(item => !item.errors.length).length,
    invalidCount: normalized.filter(item => item.errors.length).length,
    rows: normalized.map(item => ({
      rowNumber: item.rowNumber,
      employee: item.employee,
      errors: item.errors
    })),
    accountProvisioning: false,
    invitationEmailsSent: false,
    biometricMappingsCreated: false,
    message: valid
      ? "Roster validation passed. No records have been written. Explicit confirmation is required to commit."
      : "Roster validation found issues. No records have been written."
  };
}

function commitEmployeeRoster_(actor, input) {
  const preview = previewEmployeeRoster_(input);
  if (!preview.valid) throw new Error("Roster validation failed. Correct the preview errors before committing.");
  const currentActor = requireEmployeeEditPermission_(actor);
  let employees = preview.rows.map(item => item.employee);
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Employee_ID","First_Name","Middle_Name","Last_Name","Email","Mobile",
    "Department_ID","Position_ID","Employment_Type","Hire_Date","Basic_Salary",
    "Status","Created_At","Updated_At","Employment_Category","Last_Working_Day"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let batchId = Utilities.getUuid();
  try {
    requireEmployeeEditPermission_(actor);
    // Recheck collisions and department/position status while holding the lock.
    const fresh = previewEmployeeRoster_(input);
    if (!fresh.valid) throw new Error("Roster changed during validation. Run preview again.");
    // Commit the exact normalized rows from the final validation under lock.
    employees = fresh.rows.map(item => item.employee);
    const rows = employees.map(e => {
      const row = new Array(sheet.getLastColumn()).fill("");
      row[map.Employee_ID]=e.employeeId;
      row[map.First_Name]=e.firstName;
      row[map.Middle_Name]=e.middleName;
      row[map.Last_Name]=e.lastName;
      row[map.Email]=e.email;
      row[map.Mobile]=e.mobile;
      row[map.Department_ID]=e.departmentId;
      row[map.Position_ID]=e.positionId;
      row[map.Employment_Type]=e.employmentType;
      row[map.Hire_Date]=e.hireDate ? new Date(e.hireDate+"T00:00:00") : "";
      row[map.Basic_Salary]=e.basicSalary;
      row[map.Status]=e.status;
      row[map.Created_At]=new Date();
      row[map.Updated_At]=new Date();
      row[map.Employment_Category]=e.employmentCategory;
      row[map.Last_Working_Day]=e.lastWorkingDay ? new Date(e.lastWorkingDay+"T00:00:00") : "";
      if (map.Employment_Details_Status !== undefined) row[map.Employment_Details_Status]=e.employmentDetailsStatus;
      return row;
    });
    const startRow=sheet.getLastRow()+1;
    sheet.getRange(startRow,1,rows.length,rows[0].length).setValues(rows);
  } finally {
    lock.releaseLock();
  }

  let auditLogged=true;
  let auditWarning="";
  try {
    writeAuditLog_(currentActor.userId,currentActor.role,"IMPORT_EMPLOYEE_ROSTER","EMPLOYEE_ROSTER",batchId,{
      employeeIds:employees.map(e=>e.employeeId),
      count:employees.length,
      accountProvisioning:false,
      biometricMappingsCreated:false
    });
  } catch (error) {
    auditLogged=false;
    auditWarning="Employee rows were committed, but the audit log could not be confirmed: "+error.message;
    console.error(auditWarning);
  }
  return {
    ok:true,
    batchId:batchId,
    importedCount:employees.length,
    employeeIds:employees.map(e=>e.employeeId),
    accountsCreated:0,
    invitationEmailsSent:0,
    biometricMappingsCreated:0,
    auditLogged:auditLogged,
    auditWarning:auditWarning,
    message:auditLogged
      ? "Employee roster committed. No accounts, invitations, or biometric mappings were created."
      : "Employee roster committed, but audit logging needs administrator review."
  };
}


/**
 * One-time schema migration. Appends missing employee fields without moving,
 * deleting, or rewriting existing columns or employee records.
 * Run manually in the copied/test Apps Script project before testing.
 */
function migrateEmployeeEmploymentColumns_() {
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const required = ["Employment_Category", "Last_Working_Day", "Employment_Details_Status"];
  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(value => String(value || "").trim());
  const missing = required.filter(name => !headers.includes(name));
  if (missing.length) {
    sheet.getRange(1, lastColumn + 1, 1, missing.length).setValues([missing]);
  }
  return {
    ok: true,
    added: missing,
    message: missing.length
      ? "Employment columns appended. Existing employee data and column order were preserved."
      : "Employment columns already exist; no changes were needed."
  };
}
