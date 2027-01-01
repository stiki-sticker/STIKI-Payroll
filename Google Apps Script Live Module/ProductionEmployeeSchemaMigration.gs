/**
 * STIKI Payroll - Guarded production employee schema migration.
 *
 * This utility is intentionally separate from setupDatabase().
 * Preview is read-only. Apply appends only the three approved employee
 * headers and never rewrites, reorders, clears, or migrates employee rows.
 *
 * Run previewProductionEmployeeEmploymentSchemaMigration() first.
 * Run applyProductionEmployeeEmploymentSchemaMigration() only after
 * reviewing the preview output and confirming the Script Property.
 */

const PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_ = Object.freeze({
  EXPECTED_DATABASE_SPREADSHEET_ID: "1GdNZiY_Zvms46CDBejUFyhEkEKJD_oYsCZGZzlxWrc4",
  SHEET_NAME: "Employees",
  REQUIRED_HEADERS: Object.freeze([
    "Employment_Category",
    "Last_Working_Day",
    "Employment_Details_Status"
  ]),
  ANCHOR_HEADERS: Object.freeze([
    "Employee_ID",
    "First_Name",
    "Last_Name",
    "Employment_Type",
    "Hire_Date",
    "Status"
  ])
});

/**
 * Read-only preview of the production employee schema.
 * Does not create sheets or write spreadsheet data.
 */
function previewProductionEmployeeEmploymentSchemaMigration() {
  const context = getProductionEmployeeEmploymentSchemaContext_();
  return {
    ok: true,
    mode: "PREVIEW_ONLY",
    spreadsheetName: context.spreadsheet.getName(),
    spreadsheetId: context.spreadsheet.getId(),
    sheetName: context.sheet.getName(),
    lastRow: context.sheet.getLastRow(),
    currentHeaders: context.headers,
    requiredHeaders: PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_.REQUIRED_HEADERS.slice(),
    missingHeaders: context.missingHeaders,
    wouldAppend: context.missingHeaders.length,
    message: context.missingHeaders.length
      ? "Preview only. The listed headers would be appended; no data has been changed."
      : "All approved employment headers already exist. No schema change is needed."
  };
}

/**
 * Appends only missing approved employment headers to the verified production
 * Employees sheet. Existing columns and all employee data remain untouched.
 */
function applyProductionEmployeeEmploymentSchemaMigration() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error("Could not acquire the script lock. No schema changes were made.");
  }

  try {
    // Revalidate the database ID and sheet structure while holding the lock.
    const context = getProductionEmployeeEmploymentSchemaContext_();

    if (!context.missingHeaders.length) {
      return {
        ok: true,
        mode: "APPLY",
        spreadsheetName: context.spreadsheet.getName(),
        spreadsheetId: context.spreadsheet.getId(),
        sheetName: context.sheet.getName(),
        added: [],
        message: "All approved employment headers already exist. No changes were needed."
      };
    }

    const startColumn = context.sheet.getLastColumn() + 1;
    context.sheet
      .getRange(1, startColumn, 1, context.missingHeaders.length)
      .setValues([context.missingHeaders]);

    SpreadsheetApp.flush();

    const verifiedLastColumn = context.sheet.getLastColumn();
    const verifiedHeaders = context.sheet
      .getRange(1, 1, 1, verifiedLastColumn)
      .getDisplayValues()[0]
      .map(value => String(value || "").trim());

    const stillMissing = PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_.REQUIRED_HEADERS
      .filter(header => !verifiedHeaders.includes(header));

    if (stillMissing.length) {
      throw new Error(
        "Post-write verification failed. Missing headers: " + stillMissing.join(", ")
      );
    }

    return {
      ok: true,
      mode: "APPLY",
      spreadsheetName: context.spreadsheet.getName(),
      spreadsheetId: context.spreadsheet.getId(),
      sheetName: context.sheet.getName(),
      added: context.missingHeaders,
      message: context.missingHeaders.length
        ? "Approved employment headers appended and verified. Existing employee rows were not rewritten."
        : "No schema changes were needed."
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Resolves and validates the exact production database and Employees sheet.
 * Throws before any write if the Script Property points elsewhere.
 */
function getProductionEmployeeEmploymentSchemaContext_() {
  const expectedId =
    PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_.EXPECTED_DATABASE_SPREADSHEET_ID;
  const configuredId = PropertiesService.getScriptProperties()
    .getProperty("DATABASE_SPREADSHEET_ID");

  if (!configuredId) {
    throw new Error(
      "DATABASE_SPREADSHEET_ID is not configured. No schema changes were made."
    );
  }

  if (configuredId !== expectedId) {
    throw new Error(
      "Production database safety check failed: DATABASE_SPREADSHEET_ID does not " +
      "match the approved production spreadsheet. No schema changes were made."
    );
  }

  const spreadsheet = SpreadsheetApp.openById(expectedId);
  if (spreadsheet.getId() !== expectedId) {
    throw new Error("Opened spreadsheet ID did not match the approved production ID.");
  }

  const sheet = spreadsheet.getSheetByName(
    PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_.SHEET_NAME
  );
  if (!sheet) {
    throw new Error(
      "Required Employees sheet was not found. This migration will not create it."
    );
  }

  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 1 || sheet.getLastRow() < 1) {
    throw new Error(
      "Employees sheet has no header row. This migration will not initialize it."
    );
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn)
    .getDisplayValues()[0]
    .map(value => String(value || "").trim());

  const nonBlankHeaders = headers.filter(Boolean);
  const duplicateHeaders = nonBlankHeaders.filter(
    (header, index) => nonBlankHeaders.indexOf(header) !== index
  );
  if (duplicateHeaders.length) {
    throw new Error(
      "Duplicate employee headers detected: " +
      Array.from(new Set(duplicateHeaders)).join(", ") +
      ". Review the sheet manually; no schema changes were made."
    );
  }

  const missingAnchors = PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_.ANCHOR_HEADERS
    .filter(header => !headers.includes(header));
  if (missingAnchors.length) {
    throw new Error(
      "Employees sheet does not match the expected schema. Missing anchor headers: " +
      missingAnchors.join(", ") + ". No schema changes were made."
    );
  }

  const missingHeaders = PRODUCTION_EMPLOYEE_SCHEMA_MIGRATION_.REQUIRED_HEADERS
    .filter(header => !headers.includes(header));

  return {
    spreadsheet,
    sheet,
    headers,
    missingHeaders
  };
}
