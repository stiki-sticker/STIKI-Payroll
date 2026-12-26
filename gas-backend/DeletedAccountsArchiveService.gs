/**
 * STIKI Payroll - Deleted Accounts Archive
 *
 * This archive is intentionally separate from the historical business archive.
 * It stores former employee profile snapshots only after a future deletion
 * workflow has been implemented and independently verified.
 *
 * Bootstrap creates headers only. It does NOT copy employee data, delete
 * Firebase identities, clear active profiles, or modify payroll history.
 */

const DELETED_ACCOUNTS_ARCHIVE_CONFIG = Object.freeze({
  PROPERTY_KEY: "STIKI_DELETED_ACCOUNTS_ARCHIVE_ID",
  EXPECTED_ARCHIVE_ID: "1KQEJMiwKLKy5FP_6S_F0MqVpPlslOqaRr2nDmuPDi8E",
  ACTIVE_DATABASE_ID: "1GdNZiY_Zvms46CDBejUFyhEkEKJD_oYsCZGZzlxWrc4",
  EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY: "STIKI_ARCHIVE_SPREADSHEET_ID",
  PROFILE_SHEET: "Deleted_Account_Profiles",
  ACCESS_LOG_SHEET: "Archive_Access_Log",
  README_SHEET: "Archive_Readme"
});

const DELETED_ACCOUNT_PROFILE_HEADERS = Object.freeze([
  "Archive_Record_ID",
  "Deletion_Job_ID",
  "Employee_ID",
  "User_ID",
  "Account_Generation",
  "Firebase_UID",
  "First_Name",
  "Middle_Name",
  "Last_Name",
  "Email",
  "Mobile",
  "Department_ID",
  "Position_ID",
  "Employment_Type",
  "Hire_Date",
  "Basic_Salary",
  "Employment_Status",
  "Account_Status",
  "Original_Created_At",
  "Archived_At",
  "Archived_By",
  "Verification_Status",
  "Data_SHA256"
]);

const DELETED_ACCOUNT_ACCESS_HEADERS = Object.freeze([
  "Access_ID",
  "Timestamp",
  "Actor_User_ID",
  "Actor_Role",
  "Action",
  "Archive_Record_ID",
  "Employee_ID",
  "Details"
]);

/**
 * READ-ONLY diagnostic.
 * Logs the complete result in Apps Script Executions and returns it.
 * Does not create sheets, write Script Properties, or change spreadsheet data.
 */
function getDeletedAccountsArchiveStatus() {
  const cfg = DELETED_ACCOUNTS_ARCHIVE_CONFIG;
  const properties = PropertiesService.getScriptProperties();
  const configuredId = properties.getProperty(cfg.PROPERTY_KEY) || "";
  const historicalId = properties.getProperty(
    cfg.EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY
  ) || "";

  const result = {
    ok: true,
    configured: Boolean(configuredId),
    archiveSpreadsheetId: configuredId,
    expectedArchiveSpreadsheetId: cfg.EXPECTED_ARCHIVE_ID,
    activeDatabaseId: cfg.ACTIVE_DATABASE_ID,
    historicalArchiveSpreadsheetId: historicalId,
    idsAreDistinct: Boolean(
      configuredId &&
      configuredId !== cfg.ACTIVE_DATABASE_ID &&
      configuredId !== historicalId
    ),
    propertyMatchesExpectedArchive: configuredId === cfg.EXPECTED_ARCHIVE_ID,
    archiveAccessible: false,
    profileSheetExists: false,
    accessLogSheetExists: false,
    profileHeadersVerified: false,
    accessLogHeadersVerified: false,
    diagnosticError: ""
  };

  if (configuredId) {
    try {
      if (configuredId !== cfg.ACTIVE_DATABASE_ID &&
          configuredId !== historicalId) {
        const archive = SpreadsheetApp.openById(configuredId);
        result.archiveAccessible = archive.getId() === configuredId;

        const profileSheet = archive.getSheetByName(cfg.PROFILE_SHEET);
        const accessLogSheet = archive.getSheetByName(cfg.ACCESS_LOG_SHEET);

        result.profileSheetExists = Boolean(profileSheet);
        result.accessLogSheetExists = Boolean(accessLogSheet);

        if (profileSheet) {
          result.profileHeadersVerified =
            deletedArchiveHeadersMatch_(profileSheet, DELETED_ACCOUNT_PROFILE_HEADERS);
        }
        if (accessLogSheet) {
          result.accessLogHeadersVerified =
            deletedArchiveHeadersMatch_(accessLogSheet, DELETED_ACCOUNT_ACCESS_HEADERS);
        }
      }
    } catch (error) {
      result.diagnosticError = String(error && error.message ? error.message : error);
    }
  }

  result.readyForArchiveSetup = Boolean(
    result.propertyMatchesExpectedArchive &&
    result.idsAreDistinct &&
    result.archiveAccessible &&
    result.profileSheetExists &&
    result.accessLogSheetExists &&
    result.profileHeadersVerified &&
    result.accessLogHeadersVerified
  );

  Logger.log("STIKI DELETED ACCOUNTS ARCHIVE STATUS");
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/** Compare the existing first row without changing the sheet. */
function deletedArchiveHeadersMatch_(sheet, expectedHeaders) {
  if (!sheet || sheet.getLastColumn() !== expectedHeaders.length) return false;
  const actual = sheet.getRange(1, 1, 1, expectedHeaders.length)
    .getDisplayValues()[0];
  return JSON.stringify(actual) === JSON.stringify(expectedHeaders);
}

/**
 * MUTATING SETUP — run only after reviewing the existing archive.
 * Creates/verifies empty tabs and stores the dedicated Script Property.
 * Does not copy employee data or delete/modify employee accounts.
 */
function configureDeletedAccountsArchive() {
  const cfg = DELETED_ACCOUNTS_ARCHIVE_CONFIG;

  if (cfg.EXPECTED_ARCHIVE_ID === cfg.ACTIVE_DATABASE_ID) {
    throw new Error("Safety check failed: deleted-account archive matches the active database.");
  }

  const properties = PropertiesService.getScriptProperties();
  const historicalArchiveId = properties.getProperty(
    cfg.EXISTING_HISTORICAL_ARCHIVE_PROPERTY_KEY
  ) || "";

  if (historicalArchiveId && historicalArchiveId === cfg.EXPECTED_ARCHIVE_ID) {
    throw new Error("Safety check failed: deleted-account archive matches the historical business archive.");
  }

  const configuredId = properties.getProperty(cfg.PROPERTY_KEY) || "";
  if (configuredId && configuredId !== cfg.EXPECTED_ARCHIVE_ID) {
    throw new Error("A different deleted-account archive is already configured. Resolve it manually; no changes were made.");
  }

  const active = SpreadsheetApp.openById(cfg.ACTIVE_DATABASE_ID);
  const archive = SpreadsheetApp.openById(cfg.EXPECTED_ARCHIVE_ID);

  if (active.getId() === archive.getId()) {
    throw new Error("Safety check failed: active database and deleted-account archive are the same spreadsheet.");
  }
  if (historicalArchiveId && archive.getId() === historicalArchiveId) {
    throw new Error("Safety check failed: deleted-account archive and historical archive are the same spreadsheet.");
  }

  ensureDeletedArchiveSheet_(archive, cfg.PROFILE_SHEET, DELETED_ACCOUNT_PROFILE_HEADERS);
  ensureDeletedArchiveSheet_(archive, cfg.ACCESS_LOG_SHEET, DELETED_ACCOUNT_ACCESS_HEADERS);

  let readme = archive.getSheetByName(cfg.README_SHEET);
  if (!readme) readme = archive.insertSheet(cfg.README_SHEET);

  const readmeValues = [
    ["STIKI Deleted Accounts Archive", "Dedicated former-employee profile archive"],
    ["Archive Spreadsheet ID", archive.getId()],
    ["Active Payroll Database ID", active.getId()],
    ["Historical Business Archive ID", historicalArchiveId || "Configured separately"],
    ["Purpose", "Profile snapshot archive only; payroll and attendance history remain in the active database."],
    ["Credentials", "Never store passwords, password hashes, salts, session tokens, or API secrets here."],
    ["Deletion Safety", "No profile may be scrubbed until archive read-back verification succeeds."],
    ["Access", "Restrict Google Sheets sharing to authorized Developers only."]
  ];

  readme.clearContents();
  readme.getRange(1, 1, readmeValues.length, 2).setValues(readmeValues);
  readme.setFrozenRows(1);
  readme.autoResizeColumns(1, 2);

  SpreadsheetApp.flush();

  const verified = SpreadsheetApp.openById(cfg.EXPECTED_ARCHIVE_ID);
  verifyDeletedArchiveHeaders_(
    verified.getSheetByName(cfg.PROFILE_SHEET),
    DELETED_ACCOUNT_PROFILE_HEADERS
  );
  verifyDeletedArchiveHeaders_(
    verified.getSheetByName(cfg.ACCESS_LOG_SHEET),
    DELETED_ACCOUNT_ACCESS_HEADERS
  );

  properties.setProperty(cfg.PROPERTY_KEY, verified.getId());

  const result = {
    ok: true,
    configured: true,
    archiveSpreadsheetId: verified.getId(),
    archiveUrl: verified.getUrl(),
    activeDatabaseId: active.getId(),
    historicalArchiveSpreadsheetId: historicalArchiveId,
    profileSheet: cfg.PROFILE_SHEET,
    accessLogSheet: cfg.ACCESS_LOG_SHEET,
    headersVerified: true,
    dataCopied: 0,
    employeeRecordsChanged: 0
  };

  Logger.log("STIKI DELETED ACCOUNTS ARCHIVE CONFIGURATION");
  Logger.log(JSON.stringify(result, null, 2));
  return result;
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
