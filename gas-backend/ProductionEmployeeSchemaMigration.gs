/**
 * STIKI Payroll — Production Employees schema migration
 *
 * Purpose:
 * Append only the three approved employment-detail headers to the live
 * production Employees sheet. Existing columns and employee records are
 * never moved, cleared, or rewritten.
 *
 * Run manually from the LIVE Apps Script project only after the migration
 * code has been merged/deployed and the production Script Property has
 * been verified.
 */

function migrateProductionEmployeeEmploymentColumns() {
  const EXPECTED_PRODUCTION_SPREADSHEET_ID =
    "1GdNZiY_Zvms46CDBejUFyhEkEKJD_oYsCZGZzlxWrc4";

  const requiredExistingHeaders = [
    "Employee_ID",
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
    "Status",
    "Created_At",
    "Updated_At",
    "Permanently_Deleted_At"
  ];

  const approvedNewHeaders = [
    "Employment_Category",
    "Last_Working_Day",
    "Employment_Details_Status"
  ];

  const configuredId = PropertiesService.getScriptProperties()
    .getProperty("DATABASE_SPREADSHEET_ID");

  if (configuredId !== EXPECTED_PRODUCTION_SPREADSHEET_ID) {
    throw new Error(
      "Safety stop: DATABASE_SPREADSHEET_ID does not match the approved production spreadsheet. No changes were made."
    );
  }

  const ss = SpreadsheetApp.openById(configuredId);
  if (ss.getId() !== EXPECTED_PRODUCTION_SPREADSHEET_ID) {
    throw new Error(
      "Safety stop: opened spreadsheet ID does not match production. No changes were made."
    );
  }

  const sheet = ss.getSheetByName("Employees");
  if (!sheet) {
    throw new Error(
      "Safety stop: production Employees sheet was not found. No changes were made."
    );
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const lastColumn = sheet.getLastColumn();
    if (lastColumn < requiredExistingHeaders.length) {
      throw new Error(
        "Safety stop: production Employees has fewer columns than the approved existing schema. No changes were made."
      );
    }

    const headers = sheet
      .getRange(1, 1, 1, lastColumn)
      .getDisplayValues()[0]
      .map(value => String(value || "").trim());

    // Guard against a similarly named or reordered sheet before writing.
    const actualExistingPrefix = headers.slice(
      0,
      requiredExistingHeaders.length
    );
    const prefixMatches = requiredExistingHeaders.every(
      (name, index) => actualExistingPrefix[index] === name
    );

    if (!prefixMatches) {
      throw new Error(
        "Safety stop: the first 15 Employees headers do not exactly match the approved production header order. No changes were made."
      );
    }

    const nonEmptyHeaders = headers.filter(Boolean);
    if (new Set(nonEmptyHeaders).size !== nonEmptyHeaders.length) {
      throw new Error(
        "Safety stop: duplicate headers exist in production Employees. No changes were made."
      );
    }

    const missingApprovedHeaders = approvedNewHeaders.filter(
      name => !headers.includes(name)
    );

    if (missingApprovedHeaders.length) {
      sheet
        .getRange(1, lastColumn + 1, 1, missingApprovedHeaders.length)
        .setValues([missingApprovedHeaders]);
    }

    SpreadsheetApp.flush();

    const finalLastColumn = sheet.getLastColumn();
    const finalHeaders = sheet
      .getRange(1, 1, 1, finalLastColumn)
      .getDisplayValues()[0]
      .map(value => String(value || "").trim());

    const stillMissing = approvedNewHeaders.filter(
      name => !finalHeaders.includes(name)
    );

    if (stillMissing.length) {
      throw new Error(
        "Verification failed: these approved headers are still missing: " +
        stillMissing.join(", ")
      );
    }

    const finalNonEmptyHeaders = finalHeaders.filter(Boolean);
    if (new Set(finalNonEmptyHeaders).size !== finalNonEmptyHeaders.length) {
      throw new Error(
        "Verification failed: duplicate Employees headers exist after migration."
      );
    }

    return {
      ok: true,
      spreadsheetId: ss.getId(),
      sheetName: sheet.getName(),
      added: missingApprovedHeaders,
      verified: approvedNewHeaders,
      existingColumnsPreserved: true,
      employeeRowsRewritten: false,
      message: missingApprovedHeaders.length
        ? "Approved employment columns appended and verified."
        : "All approved employment columns already exist; no changes were needed."
    };
  } finally {
    lock.releaseLock();
  }
}
