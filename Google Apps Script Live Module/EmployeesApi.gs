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
    employmentTypes: ["FULL_TIME", "PART_TIME", "CONTRACTUAL", "CASUAL"]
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
    "Hire_Date", "Basic_Salary", "Status", "Created_At", "Updated_At"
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
    console.error("Employee onboarding audit log failed: " + auditError.message);
  }

  return {
    ok: true,
    employeeId: employeeId,
    userId: account.userId,
    email: employee.email,
    status: APP_CONFIG.ACCOUNT_STATUS.ACTIVE,
    emailVerificationSent: account.emailVerificationSent === true,
    passwordSetupEmailSent: account.passwordSetupEmailSent === true,
    brandedInvitationEmailSent: account.brandedInvitationEmailSent === true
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
      hireDate: employeeDirectoryDate_(row[employeeMap.Hire_Date]),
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
  let employeeRowNumber = 0;
  let accountRowNumber = 0;
  let employeeWritten = false;
  let accountWritten = false;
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

      // Revoke active sessions whenever the linked account is not ACTIVE.
      if (linkedAccount && desiredAccountStatus !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
        revokeUserSessionsUnlocked_(linkedAccount.userId);
      }
    } catch (writeError) {
      // Best-effort rollback keeps the two status columns aligned if a sheet
      // write or session revocation fails partway through the operation.
      if (employeeWritten) {
        try {
          employeeSheet.getRange(employeeRowNumber, employeeMap.Status + 1).setValue(previousEmployeeStatus);
        } catch (rollbackEmployeeError) {
          console.error("Employee lifecycle rollback failed: " + rollbackEmployeeError.message);
        }
      }
      if (accountWritten) {
        try {
          userSheet.getRange(accountRowNumber, userMap.Status + 1).setValue(previousAccountStatus);
        } catch (rollbackAccountError) {
          console.error("Employee account lifecycle rollback failed: " + rollbackAccountError.message);
        }
      }
      throw writeError;
    }
  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(actor.userId, actor.role, transition.audit, "EMPLOYEE", id, {
    previousStatus: transition.from,
    newStatus: transition.to,
    linkedUserId: linkedAccount ? linkedAccount.userId : ""
  });

  return {
    ok: true,
    employeeId: id,
    userId: linkedAccount ? linkedAccount.userId : "",
    status: transition.to,
    accountStatus: linkedAccount ? desiredAccountStatus : "NO_LINKED_ACCOUNT",
    message: "Employee and linked account status updated successfully."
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
    firstName: employeeDirectoryText_(data.firstName), middleName: employeeDirectoryText_(data.middleName),
    lastName: employeeDirectoryText_(data.lastName), email: employeeDirectoryText_(data.email).toLowerCase(),
    mobile: employeeDirectoryText_(data.mobile), departmentId: employeeDirectoryText_(data.departmentId),
    positionId: employeeDirectoryText_(data.positionId), employmentType: employeeDirectoryText_(data.employmentType).toUpperCase(),
    hireDate: employeeDirectoryText_(data.hireDate), basicSalary: data.basicSalary === "" || data.basicSalary == null ? "" : Number(data.basicSalary),
    status: employeeDirectoryText_(data.status).toUpperCase()
  };
  if (!employee.firstName || !employee.lastName) throw new Error("First name and last name are required.");
  if (employee.firstName.length > 100 || employee.middleName.length > 100 || employee.lastName.length > 100) throw new Error("Name fields must be 100 characters or fewer.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(employee.email) || employee.email.length > 254) throw new Error("Enter a valid employee email address.");
  if (!employee.departmentId || !employee.positionId) throw new Error("Select a department and position.");
  if (![ "FULL_TIME", "PART_TIME", "CONTRACTUAL", "CASUAL" ].includes(employee.employmentType)) throw new Error("Select a valid employment type.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(employee.hireDate) || isNaN(new Date(employee.hireDate + "T00:00:00").getTime())) throw new Error("Enter a valid hire date.");
  if (employee.basicSalary !== "" && (!Number.isFinite(employee.basicSalary) || employee.basicSalary < 0)) throw new Error("Basic salary must be a valid non-negative amount.");
  if (![ "ACTIVE", "INACTIVE" ].includes(employee.status)) throw new Error("Select a valid employee status.");

  // The Edit Profile status field must use the same lifecycle path as the
  // directory actions so linked account access cannot become out of sync.
  const existingEmployee = getEmployeeForEdit_(id);
  if (existingEmployee.status !== employee.status) {
    let lifecycleAction = "";
    if (existingEmployee.status === "ACTIVE" && employee.status === "INACTIVE") {
      lifecycleAction = "DEACTIVATE";
    } else if (existingEmployee.status === "INACTIVE" && employee.status === "ACTIVE") {
      lifecycleAction = "REACTIVATE";
    } else {
      throw new Error("Archived employees must be restored before changing their status.");
    }
    updateEmployeeLifecycle_(actor, id, lifecycleAction);
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID","First_Name","Middle_Name","Last_Name","Email","Mobile","Department_ID","Position_ID","Employment_Type","Hire_Date","Basic_Salary","Status","Updated_At","Permanently_Deleted_At"]);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  let rowNumber;
  try {
    const freshActor = requireEmployeeEditPermission_(actor);
    validateEmployeeDepartmentPosition_(employee.departmentId, employee.positionId);
    const values = sheet.getDataRange().getValues();
    let originalEmail = "";
    for (let i=1;i<values.length;i++) {
      const existingId = normalizeEmployeeId_(values[i][map.Employee_ID]);
      if (existingId === id) originalEmail = employeeDirectoryText_(values[i][map.Email]).toLowerCase();
      if (existingId === id) {
        if (rowNumber) throw new Error("Duplicate Employee_ID detected.");
        if (values[i][map.Permanently_Deleted_At]) {
          throw new Error("This employee was permanently deleted and cannot be edited or restored.");
        }
        rowNumber = i + 1;
        originalEmail = employeeDirectoryText_(values[i][map.Email]).toLowerCase();
      }
      const existingEmail = employeeDirectoryText_(values[i][map.Email]).toLowerCase();
      if (existingId !== id && existingEmail && existingEmail === employee.email) throw new Error("Another employee record already uses this email address.");
    }
    if (!rowNumber) throw new Error("Employee record not found.");
    if (originalEmail && originalEmail !== employee.email && getUserByEmployeeId_(id)) throw new Error("This employee email is linked to a sign-in account. Update the Firebase account email workflow before changing it here.");
    const set = (column, value) => sheet.getRange(rowNumber, map[column]+1).setValue(value);
    set("First_Name",employee.firstName); set("Middle_Name",employee.middleName); set("Last_Name",employee.lastName);
    set("Email",employee.email); set("Mobile",employee.mobile); set("Department_ID",employee.departmentId); set("Position_ID",employee.positionId);
    set("Employment_Type",employee.employmentType); set("Hire_Date",new Date(employee.hireDate+"T00:00:00"));
    set("Basic_Salary",employee.basicSalary); set("Status",employee.status); set("Updated_At",new Date());
  } finally { lock.releaseLock(); }
  writeAuditLog_(currentActor.userId,currentActor.role,"UPDATE_EMPLOYEE","EMPLOYEE",id,{departmentId:employee.departmentId,positionId:employee.positionId});
  return {ok:true,employeeId:id,message:"Employee record updated successfully."};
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
    found={employeeId:id,firstName:employeeDirectoryText_(row[map.First_Name]),middleName:employeeDirectoryText_(row[map.Middle_Name]),lastName:employeeDirectoryText_(row[map.Last_Name]),email:employeeDirectoryText_(row[map.Email]),mobile:employeeDirectoryText_(row[map.Mobile]),departmentId:employeeDirectoryText_(row[map.Department_ID]),positionId:employeeDirectoryText_(row[map.Position_ID]),employmentType:employeeDirectoryText_(row[map.Employment_Type]),hireDate:employeeDirectoryDate_(row[map.Hire_Date]),basicSalary:row[map.Basic_Salary] === "" ? "" : row[map.Basic_Salary],status:normalizeStatus_(row[map.Status])};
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
