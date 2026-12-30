/**
 * STIKI Payroll - Deleted Accounts Archive
 *
 * Archive-only snapshot service. This file DOES NOT delete employee rows,
 * user rows, Firebase identities, sessions, payroll, or attendance records.
 *
 * Snapshot creation is intentionally an internal function. No public API route
 * is added by this file. A future deletion workflow must call this service,
 * verify the returned result, and independently implement rollback safeguards.
 */

const DELETED_ACCOUNTS_ARCHIVE_CONFIG = Object.freeze({
  PROPERTY_KEY: "STIKI_DELETED_ACCOUNTS_ARCHIVE_ID",
  EXPECTED_ARCHIVE_ID: "1KQEJMiwKLKy5FP_6S_F0MqVpPlslOqaRr2nDmuPDi8E",
  ACTIVE_DATABASE_ID: "1GdNZiY_Zvms46CDBejUFyhEkJD_oYsCZGZzlxWrc4",
  EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY: "STIKI_ARCHIVE_SPREADSHEET_ID",
  PROFILE_SHEET: "Deleted_Account_Profiles",
  ACCESS_LOG_SHEET: "Archive_Access_Log",
  README_SHEET: "Archive_Readme",
  DELETION_LEDGER_SHEET: "Account_Deletion_Ledger"
});

const DELETED_ACCOUNT_PROFILE_HEADERS = Object.freeze([
  "Archive_Record_ID", "Deletion_Job_ID", "Employee_ID", "User_ID",
  "Account_Generation", "Firebase_UID", "First_Name", "Middle_Name",
  "Last_Name", "Email", "Mobile", "Department_ID", "Position_ID",
  "Employment_Type", "Hire_Date", "Basic_Salary", "Employment_Status",
  "Account_Status", "Original_Created_At", "Archived_At", "Archived_By",
  "Verification_Status", "Data_SHA256"
]);

const DELETED_ACCOUNT_ACCESS_HEADERS = Object.freeze([
  "Access_ID", "Timestamp", "Actor_User_ID", "Actor_Role", "Action",
  "Archive_Record_ID", "Employee_ID", "Details"
]);

// Operational deletion state only; never store credentials or tokens.
const ACCOUNT_DELETION_LEDGER_HEADERS = Object.freeze([
  "Deletion_Job_ID", "Employee_ID", "User_ID", "Account_Generation",
  "Firebase_UID", "Email", "Deletion_Status", "Firebase_Cleanup_Status",
  "Archive_Record_ID", "Requested_By", "Requested_At", "Firebase_Verified_At",
  "Completed_At", "Email_Reuse_Allowed", "Last_Error", "Updated_At", "Notes"
]);

const DELETED_ACCOUNT_SOURCE_EMPLOYEE_FIELDS = Object.freeze([
  "Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Email",
  "Mobile", "Department_ID", "Position_ID", "Employment_Type",
  "Hire_Date", "Basic_Salary", "Status", "Created_At"
]);

/** Read-only archive configuration and schema diagnostic. */
function getDeletedAccountsArchiveStatus() {
  const cfg = DELETED_ACCOUNTS_ARCHIVE_CONFIG;
  const properties = PropertiesService.getScriptProperties();
  const configuredId = properties.getProperty(cfg.PROPERTY_KEY) || "";
  const historicalId = properties.getProperty(cfg.EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY) || "";
  const result = {
    ok: true,
    configured: Boolean(configuredId),
    archiveSpreadsheetId: configuredId,
    expectedArchiveSpreadsheetId: cfg.EXPECTED_ARCHIVE_ID,
    activeDatabaseId: cfg.ACTIVE_DATABASE_ID,
    historicalArchiveSpreadsheetId: historicalId,
    idsAreDistinct: Boolean(configuredId && configuredId !== cfg.ACTIVE_DATABASE_ID && configuredId !== historicalId),
    propertyMatchesExpectedArchive: configuredId === cfg.EXPECTED_ARCHIVE_ID,
    archiveAccessible: false,
    profileSheetExists: false,
    accessLogSheetExists: false,
    profileHeadersVerified: false,
    accessLogHeadersVerified: false,
    deletionLedgerSheetExists: false,
    deletionLedgerHeadersVerified: false,
    diagnosticError: ""
  };

  if (configuredId && configuredId !== cfg.ACTIVE_DATABASE_ID && configuredId !== historicalId) {
    try {
      const archive = SpreadsheetApp.openById(configuredId);
      result.archiveAccessible = archive.getId() === configuredId;
      const profile = archive.getSheetByName(cfg.PROFILE_SHEET);
      const accessLog = archive.getSheetByName(cfg.ACCESS_LOG_SHEET);
      const deletionLedger = archive.getSheetByName(cfg.DELETION_LEDGER_SHEET);
      result.profileSheetExists = Boolean(profile);
      result.accessLogSheetExists = Boolean(accessLog);
      result.profileHeadersVerified = Boolean(profile && deletedArchiveHeadersMatch_(profile, DELETED_ACCOUNT_PROFILE_HEADERS));
      result.accessLogHeadersVerified = Boolean(accessLog && deletedArchiveHeadersMatch_(accessLog, DELETED_ACCOUNT_ACCESS_HEADERS));
      result.deletionLedgerSheetExists = Boolean(deletionLedger);
      result.deletionLedgerHeadersVerified = Boolean(deletionLedger && deletedArchiveHeadersMatch_(deletionLedger, ACCOUNT_DELETION_LEDGER_HEADERS));
    } catch (error) {
      result.diagnosticError = deletedArchiveErrorText_(error);
    }
  }

  result.readyForArchiveSetup = Boolean(
    result.propertyMatchesExpectedArchive && result.idsAreDistinct &&
    result.archiveAccessible && result.profileSheetExists &&
    result.accessLogSheetExists && result.profileHeadersVerified &&
    result.accessLogHeadersVerified && result.deletionLedgerSheetExists &&
    result.deletionLedgerHeadersVerified
  );
  result.readyForSnapshots = result.readyForArchiveSetup;
  Logger.log("STIKI DELETED ACCOUNTS ARCHIVE STATUS");
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * Legacy setup helper retained for controlled maintenance only.
 * Do not run during normal snapshot operations; it rewrites Archive_Readme.
 */
function configureDeletedAccountsArchive() {
  const cfg = DELETED_ACCOUNTS_ARCHIVE_CONFIG;
  if (cfg.EXPECTED_ARCHIVE_ID === cfg.ACTIVE_DATABASE_ID) {
    throw new Error("Safety check failed: deleted-account archive matches the active database.");
  }
  const properties = PropertiesService.getScriptProperties();
  const historicalId = properties.getProperty(cfg.EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY) || "";
  if (historicalId && historicalId === cfg.EXPECTED_ARCHIVE_ID) {
    throw new Error("Safety check failed: deleted-account archive matches the historical business archive.");
  }
  const configuredId = properties.getProperty(cfg.PROPERTY_KEY) || "";
  if (configuredId && configuredId !== cfg.EXPECTED_ARCHIVE_ID) {
    throw new Error("A different deleted-account archive is already configured. No changes were made.");
  }

  const active = SpreadsheetApp.openById(cfg.ACTIVE_DATABASE_ID);
  const archive = SpreadsheetApp.openById(cfg.EXPECTED_ARCHIVE_ID);
  if (active.getId() === archive.getId() || (historicalId && archive.getId() === historicalId)) {
    throw new Error("Archive spreadsheet IDs are not distinct.");
  }

  ensureDeletedArchiveSheet_(archive, cfg.PROFILE_SHEET, DELETED_ACCOUNT_PROFILE_HEADERS);
  ensureDeletedArchiveSheet_(archive, cfg.ACCESS_LOG_SHEET, DELETED_ACCOUNT_ACCESS_HEADERS);
  ensureDeletedArchiveSheet_(archive, cfg.DELETION_LEDGER_SHEET, ACCOUNT_DELETION_LEDGER_HEADERS);

  let readme = archive.getSheetByName(cfg.README_SHEET);
  if (!readme) readme = archive.insertSheet(cfg.README_SHEET);
  const readmeValues = [
    ["STIKI Deleted Accounts Archive", "Dedicated former-employee profile archive"],
    ["Archive Spreadsheet ID", archive.getId()],
    ["Active Payroll Database ID", active.getId()],
    ["Historical Business Archive ID", historicalId || "Configured separately"],
    ["Purpose", "Profile snapshot archive only; payroll and attendance history remain in the active database."],
    ["Credentials", "Never store passwords, password hashes, salts, session tokens, or API secrets here."],
    ["Deletion Safety", "No profile may be scrubbed until archive read-back verification succeeds."],
    ["Deletion Ledger", "Account_Deletion_Ledger tracks deletion job state, Firebase cleanup verification, and email reuse eligibility. It contains no passwords, hashes, salts, session tokens, or API secrets."],
    ["Email Reuse", "An email is not reusable until Firebase identity deletion is independently verified and the deletion workflow is completed."],
    ["Access", "Restrict Google Sheets sharing to authorized Developers only."]
  ];
  readme.clearContents();
  readme.getRange(1, 1, readmeValues.length, 2).setValues(readmeValues);
  readme.setFrozenRows(1);
  readme.autoResizeColumns(1, 2);
  SpreadsheetApp.flush();

  const verified = SpreadsheetApp.openById(cfg.EXPECTED_ARCHIVE_ID);
  verifyDeletedArchiveHeaders_(verified.getSheetByName(cfg.PROFILE_SHEET), DELETED_ACCOUNT_PROFILE_HEADERS);
  verifyDeletedArchiveHeaders_(verified.getSheetByName(cfg.ACCESS_LOG_SHEET), DELETED_ACCOUNT_ACCESS_HEADERS);
  verifyDeletedArchiveHeaders_(verified.getSheetByName(cfg.DELETION_LEDGER_SHEET), ACCOUNT_DELETION_LEDGER_HEADERS);
  properties.setProperty(cfg.PROPERTY_KEY, verified.getId());

  const result = {
    ok: true, configured: true, archiveSpreadsheetId: verified.getId(),
    archiveUrl: verified.getUrl(), activeDatabaseId: active.getId(),
    historicalArchiveSpreadsheetId: historicalId,
    profileSheet: cfg.PROFILE_SHEET, accessLogSheet: cfg.ACCESS_LOG_SHEET,
    deletionLedgerSheet: cfg.DELETION_LEDGER_SHEET,
    headersVerified: true, dataCopied: 0, employeeRecordsChanged: 0
  };
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


/**
 * Creates only the Account_Deletion_Ledger tab in the existing archive.
 * Does not rewrite Archive_Readme, change Script Properties, or alter existing rows.
 */
function configureAccountDeletionLedger() {
  const cfg = DELETED_ACCOUNTS_ARCHIVE_CONFIG;
  if (cfg.EXPECTED_ARCHIVE_ID === cfg.ACTIVE_DATABASE_ID) {
    throw new Error("Safety check failed: deletion ledger archive matches the active database.");
  }
  const properties = PropertiesService.getScriptProperties();
  const configuredId = properties.getProperty(cfg.PROPERTY_KEY) || "";
  const historicalId = properties.getProperty(cfg.EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY) || "";
  if (configuredId !== cfg.EXPECTED_ARCHIVE_ID) {
    throw new Error("Deleted Accounts Archive is not configured to the expected spreadsheet. No changes were made.");
  }
  if (configuredId === cfg.ACTIVE_DATABASE_ID || (historicalId && configuredId === historicalId)) {
    throw new Error("Safety check failed: archive spreadsheet IDs are not distinct.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const archive = SpreadsheetApp.openById(cfg.EXPECTED_ARCHIVE_ID);
    if (archive.getId() !== cfg.EXPECTED_ARCHIVE_ID) {
      throw new Error("Unexpected archive spreadsheet opened. No changes were made.");
    }
    verifyDeletedArchiveHeaders_(archive.getSheetByName(cfg.PROFILE_SHEET), DELETED_ACCOUNT_PROFILE_HEADERS);
    verifyDeletedArchiveHeaders_(archive.getSheetByName(cfg.ACCESS_LOG_SHEET), DELETED_ACCOUNT_ACCESS_HEADERS);

    const existing = archive.getSheetByName(cfg.DELETION_LEDGER_SHEET);
    if (existing) {
      verifyDeletedArchiveHeaders_(existing, ACCOUNT_DELETION_LEDGER_HEADERS);
    } else {
      const created = archive.insertSheet(cfg.DELETION_LEDGER_SHEET);
      created.getRange(1, 1, 1, ACCOUNT_DELETION_LEDGER_HEADERS.length)
        .setValues([ACCOUNT_DELETION_LEDGER_HEADERS]);
      created.setFrozenRows(1);
      created.autoResizeColumns(1, ACCOUNT_DELETION_LEDGER_HEADERS.length);
    }
    SpreadsheetApp.flush();

    const verified = SpreadsheetApp.openById(cfg.EXPECTED_ARCHIVE_ID);
    verifyDeletedArchiveHeaders_(verified.getSheetByName(cfg.DELETION_LEDGER_SHEET), ACCOUNT_DELETION_LEDGER_HEADERS);
    const result = {
      ok: true,
      created: !existing,
      sheetName: cfg.DELETION_LEDGER_SHEET,
      headersVerified: true,
      rowsAdded: 0,
      existingArchiveRecordsChanged: 0,
      activeDatabaseChanged: false,
      firebaseIdentitiesChanged: 0
    };
    Logger.log("STIKI ACCOUNT DELETION LEDGER SETUP");
    Logger.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * INTERNAL SNAPSHOT WRITER — not exposed through the public API.
 *
 * Call only with an authenticated actor context {userId, role} and an employee
 * already approved for deletion by a separately reviewed workflow.
 *
 * This function requires the employee to be ARCHIVED and the actor to be a
 * currently active DEVELOPER. It writes one profile snapshot, reads it back,
 * verifies every field and SHA-256 digest, then writes an access-log entry.
 *
 * Example internal call shape:
 * createDeletedAccountArchiveSnapshot_(actorContext, "EMP-001", deletionJobId)
 */
function createDeletedAccountArchiveSnapshot_(actor, employeeId, deletionJobId) {
  const employeeIdNormalized = normalizeEmployeeId_(employeeId);
  if (!employeeIdNormalized) throw new Error("Employee ID is required.");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const authorizedActor = assertActor_(actor);
    if (normalizeRole_(authorizedActor.role) !== "DEVELOPER") {
      throw new Error("Only an active Developer may create deleted-account archive snapshots.");
    }

    const archive = openVerifiedDeletedAccountsArchive_();
    const profileSheet = archive.getSheetByName(DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET);
    const accessSheet = archive.getSheetByName(DELETED_ACCOUNTS_ARCHIVE_CONFIG.ACCESS_LOG_SHEET);
    const employee = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.EMPLOYEES), "Employee_ID", employeeIdNormalized
    );
    const user = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.USERS), "Employee_ID", employeeIdNormalized
    );

    if (!employee) throw new Error("Employee record was not found; no archive was written.");
    if (!user) throw new Error("Linked user account was not found; no archive was written.");
    if (normalizeStatus_(employee.values[employee.map.Status]) !== "ARCHIVED") {
      throw new Error("Employee must be ARCHIVED before an archive snapshot can be created.");
    }

    const jobId = String(deletionJobId || Utilities.getUuid()).trim();
    if (jobId.length > 120) throw new Error("Deletion Job ID is too long.");
    if (deletedArchiveHasValue_(profileSheet, "Employee_ID", employeeIdNormalized) ||
        deletedArchiveHasValue_(profileSheet, "Deletion_Job_ID", jobId)) {
      throw new Error("An archive snapshot already exists for this Employee ID or Deletion Job ID.");
    }

    const e = employee.map;
    const u = user.map;
    const ev = employee.values;
    const uv = user.values;
    const requiredEmployee = [
      "Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Email",
      "Mobile", "Department_ID", "Position_ID", "Employment_Type",
      "Hire_Date", "Basic_Salary", "Status", "Created_At"
    ];
    requiredEmployee.forEach(name => {
      if (e[name] === undefined) throw new Error("Employees sheet is missing required column: " + name);
    });
    ["User_ID", "Employee_ID", "Role", "Status", "Account_Generation"].forEach(name => {
      if (u[name] === undefined) throw new Error("Users sheet is missing required column: " + name);
    });

    const now = new Date();
    const archiveRecordId = Utilities.getUuid();
    const source = {
      Employee_ID: employeeIdNormalized,
      User_ID: deletedArchiveText_(uv[u.User_ID]),
      Account_Generation: deletedArchiveText_(uv[u.Account_Generation]),
      Firebase_UID: u.Firebase_UID === undefined ? "" : deletedArchiveText_(uv[u.Firebase_UID]),
      First_Name: deletedArchiveText_(ev[e.First_Name]),
      Middle_Name: deletedArchiveText_(ev[e.Middle_Name]),
      Last_Name: deletedArchiveText_(ev[e.Last_Name]),
      Email: deletedArchiveText_(ev[e.Email] || (u.Email !== undefined ? uv[u.Email] : "") || (u.Google_Email !== undefined ? uv[u.Google_Email] : "")),
      Mobile: deletedArchiveText_(ev[e.Mobile]),
      Department_ID: deletedArchiveText_(ev[e.Department_ID]),
      Position_ID: deletedArchiveText_(ev[e.Position_ID]),
      Employment_Type: deletedArchiveText_(ev[e.Employment_Type]),
      Hire_Date: deletedArchiveDateText_(ev[e.Hire_Date]),
      Basic_Salary: deletedArchiveText_(ev[e.Basic_Salary]),
      Employment_Status: normalizeStatus_(ev[e.Status]),
      Account_Status: normalizeStatus_(uv[u.Status]),
      Original_Created_At: deletedArchiveDateText_(ev[e.Created_At])
    };
    if (!source.User_ID) throw new Error("Linked User_ID is blank; no archive was written.");
    if (!source.Account_Generation) throw new Error("Account_Generation is blank; no archive was written.");

    const digest = deletedArchiveSha256_(source);
    const rowObject = Object.assign({}, source, {
      Archive_Record_ID: archiveRecordId,
      Deletion_Job_ID: jobId,
      Archived_At: now,
      Archived_By: authorizedActor.userId,
      Verification_Status: "PENDING",
      Data_SHA256: digest
    });
    const row = DELETED_ACCOUNT_PROFILE_HEADERS.map(header => rowObject[header] === undefined ? "" : rowObject[header]);
    profileSheet.appendRow(row);
    SpreadsheetApp.flush();

    const readBackRow = deletedArchiveFindUniqueRecord_(profileSheet, "Archive_Record_ID", archiveRecordId);
    if (!readBackRow) throw new Error("Archive read-back failed: newly written record cannot be found.");
    const readBack = deletedArchiveProfileRowToObject_(readBackRow.values, readBackRow.map);
    const readBackSource = {};
    Object.keys(source).forEach(key => { readBackSource[key] = readBack[key]; });
    const readBackDigest = deletedArchiveSha256_(readBackSource);
    const fieldsMatch = Object.keys(source).every(key =>
      String(readBackSource[key] === undefined ? "" : readBackSource[key]) === String(source[key])
    );
    if (!fieldsMatch || readBackDigest !== digest || readBack.Data_SHA256 !== digest) {
      throw new Error("Archive verification failed. Source records were not modified; manual review is required.");
    }

    const verificationCell = readBackRow.rowNumber;
    profileSheet.getRange(verificationCell, readBackRow.map.Verification_Status + 1).setValue("VERIFIED");
    SpreadsheetApp.flush();

    const finalRead = deletedArchiveFindUniqueRecord_(profileSheet, "Archive_Record_ID", archiveRecordId);
    if (!finalRead || deletedArchiveText_(finalRead.values[finalRead.map.Verification_Status]) !== "VERIFIED") {
      throw new Error("Final archive verification status could not be confirmed.");
    }

    deletedArchiveAppendAccessLog_(accessSheet, {
      Actor_User_ID: authorizedActor.userId,
      Actor_Role: authorizedActor.role,
      Action: "CREATE_AND_VERIFY_PROFILE_SNAPSHOT",
      Archive_Record_ID: archiveRecordId,
      Employee_ID: employeeIdNormalized,
      Details: "Snapshot read back and SHA-256 verified. No source records were changed."
    });

    const result = {
      ok: true,
      verificationStatus: "VERIFIED",
      archiveRecordId: archiveRecordId,
      deletionJobId: jobId,
      employeeId: employeeIdNormalized,
      userId: source.User_ID,
      archiveSpreadsheetId: archive.getId(),
      profileRow: finalRead.rowNumber,
      sourceRecordsChanged: 0,
      firebaseIdentityDeleted: false,
      payrollOrAttendanceChanged: false
    };
    Logger.log("STIKI DELETED ACCOUNT PROFILE SNAPSHOT");
    Logger.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    lock.releaseLock();
  }
}

function openVerifiedDeletedAccountsArchive_() {
  const cfg = DELETED_ACCOUNTS_ARCHIVE_CONFIG;
  const propertyId = PropertiesService.getScriptProperties().getProperty(cfg.PROPERTY_KEY) || "";
  if (propertyId !== cfg.EXPECTED_ARCHIVE_ID) {
    throw new Error("Deleted Accounts Archive is not configured to the expected spreadsheet. No data was written.");
  }
  if (propertyId === cfg.ACTIVE_DATABASE_ID) throw new Error("Safety failure: archive points to active database.");
  const historicalId = PropertiesService.getScriptProperties().getProperty(cfg.EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY) || "";
  if (historicalId && propertyId === historicalId) throw new Error("Safety failure: archive points to historical business archive.");

  const archive = SpreadsheetApp.openById(propertyId);
  if (archive.getId() !== cfg.EXPECTED_ARCHIVE_ID) throw new Error("Unexpected archive spreadsheet opened.");
  verifyDeletedArchiveHeaders_(archive.getSheetByName(cfg.PROFILE_SHEET), DELETED_ACCOUNT_PROFILE_HEADERS);
  verifyDeletedArchiveHeaders_(archive.getSheetByName(cfg.ACCESS_LOG_SHEET), DELETED_ACCOUNT_ACCESS_HEADERS);
  verifyDeletedArchiveHeaders_(archive.getSheetByName(cfg.DELETION_LEDGER_SHEET), ACCOUNT_DELETION_LEDGER_HEADERS);
  return archive;
}

function deletedArchiveFindUniqueRecord_(sheet, keyColumn, keyValue) {
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [keyColumn]);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const target = String(keyValue || "").trim();
  let found = null;
  values.forEach((row, index) => {
    if (String(row[map[keyColumn]] || "").trim() !== target) return;
    if (found) throw new Error("Duplicate " + keyColumn + " records detected in " + sheet.getName() + ".");
    found = { rowNumber: index + 2, values: row, map: map };
  });
  return found;
}

function deletedArchiveHasValue_(sheet, column, value) {
  return Boolean(deletedArchiveFindUniqueRecord_(sheet, column, value));
}

function deletedArchiveProfileRowToObject_(row, map) {
  const result = {};
  DELETED_ACCOUNT_PROFILE_HEADERS.forEach(header => {
    const value = row[map[header]];
    result[header] = value instanceof Date ? value.toISOString() : deletedArchiveText_(value);
  });
  return result;
}

function deletedArchiveSha256_(object) {
  const canonical = {};
  Object.keys(object).sort().forEach(key => {
    const value = object[key];
    canonical[key] = value instanceof Date ? value.toISOString() : String(value === null || value === undefined ? "" : value);
  });
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(canonical),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, "");
}

function deletedArchiveAppendAccessLog_(sheet, data) {
  verifyDeletedArchiveHeaders_(sheet, DELETED_ACCOUNT_ACCESS_HEADERS);
  const rowObject = {
    Access_ID: Utilities.getUuid(),
    Timestamp: new Date(),
    Actor_User_ID: data.Actor_User_ID,
    Actor_Role: data.Actor_Role,
    Action: data.Action,
    Archive_Record_ID: data.Archive_Record_ID,
    Employee_ID: data.Employee_ID,
    Details: data.Details
  };
  sheet.appendRow(DELETED_ACCOUNT_ACCESS_HEADERS.map(header => rowObject[header] === undefined ? "" : rowObject[header]));
  SpreadsheetApp.flush();
  const check = deletedArchiveFindUniqueRecord_(sheet, "Access_ID", rowObject.Access_ID);
  if (!check) throw new Error("Archive access log read-back failed.");
}

function deletedArchiveText_(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString();
  return String(value).trim();
}

function deletedArchiveDateText_(value) {
  if (!value) return "";
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString();
  return String(value).trim();
}

function deletedArchiveHeadersMatch_(sheet, expectedHeaders) {
  if (!sheet || sheet.getLastColumn() !== expectedHeaders.length) return false;
  const actual = sheet.getRange(1, 1, 1, expectedHeaders.length).getDisplayValues()[0];
  return JSON.stringify(actual) === JSON.stringify(expectedHeaders);
}

function ensureDeletedArchiveSheet_(spreadsheet, sheetName, headers) {
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) sheet = spreadsheet.insertSheet(sheetName);
  if (sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.autoResizeColumns(1, headers.length);
    return sheet;
  }
  verifyDeletedArchiveHeaders_(sheet, headers);
  return sheet;
}

function verifyDeletedArchiveHeaders_(sheet, headers) {
  if (!sheet) throw new Error("Required deleted-account archive sheet is missing.");
  if (sheet.getLastColumn() !== headers.length) {
    throw new Error("Archive header width mismatch in " + sheet.getName() + ".");
  }
  const actual = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  if (JSON.stringify(actual) !== JSON.stringify(headers)) {
    throw new Error("Archive headers do not match the expected schema in " + sheet.getName() + ".");
  }
}

function deletedArchiveErrorText_(error) {
  return String(error && error.message ? error.message : error);
}
