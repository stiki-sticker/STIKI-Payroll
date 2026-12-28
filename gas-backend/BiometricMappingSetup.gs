/**
 * STIKI Payroll - Biometric Mapping Sheet Setup
 *
 * Production-safe, narrowly scoped migration.
 *
 * IMPORTANT:
 * - This does NOT run setupDatabase().
 * - It only inspects or creates Biometric_Mappings.
 * - It never appends columns to an existing sheet.
 * - If an existing sheet is incomplete or has duplicate headers, it stops
 *   without changing that sheet.
 *
 * Run inspectBiometricMappingsSheet() first.
 * Run setupBiometricMappingsSheet() only after taking a spreadsheet backup
 * and approving the one-sheet production change.
 */

function inspectBiometricMappingsSheet() {
  const ss = getDatabase_();
  const sheetName = APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS;
  const expectedHeaders = SHEET_HEADERS.Biometric_Mappings;
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    return {
      ok: true,
      readOnly: true,
      sheet: sheetName,
      status: "MISSING",
      expectedHeaders: expectedHeaders.slice(),
      actionRequired: "A dedicated setup is required to create this sheet."
    };
  }

  const lastColumn = sheet.getLastColumn();
  const actualHeaders = lastColumn > 0
    ? sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
        .map(function (value) { return String(value || "").trim(); })
    : [];

  const nonEmptyHeaders = actualHeaders.filter(Boolean);
  const duplicates = nonEmptyHeaders.filter(function (header, index) {
    return nonEmptyHeaders.indexOf(header) !== index;
  });
  const missing = expectedHeaders.filter(function (header) {
    return actualHeaders.indexOf(header) === -1;
  });
  const unexpected = nonEmptyHeaders.filter(function (header) {
    return expectedHeaders.indexOf(header) === -1;
  });

  let status = "READY";
  if (duplicates.length) status = "DUPLICATE_HEADERS";
  else if (missing.length && sheet.getLastRow() <= 1 && nonEmptyHeaders.length === 0) {
    status = "EMPTY_SHEET";
  } else if (missing.length || unexpected.length) {
    status = "SCHEMA_MISMATCH";
  }

  return {
    ok: status === "READY" || status === "MISSING" || status === "EMPTY_SHEET",
    readOnly: true,
    sheet: sheetName,
    status: status,
    dataRows: Math.max(0, sheet.getLastRow() - 1),
    actualHeaders: actualHeaders,
    missingHeaders: missing,
    unexpectedHeaders: unexpected,
    duplicateHeaders: Array.from(new Set(duplicates)),
    expectedHeaders: expectedHeaders.slice()
  };
}


/**
 * Creates only the Biometric_Mappings sheet when it is completely absent.
 * Existing sheets are verified, never altered.
 */
function setupBiometricMappingsSheet() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getDatabase_();
    const sheetName = APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS;
    const expectedHeaders = SHEET_HEADERS.Biometric_Mappings;
    let sheet = ss.getSheetByName(sheetName);

    if (sheet) {
      const audit = inspectBiometricMappingsSheet();
      if (audit.status === "READY") {
        return {
          ok: true,
          created: false,
          changed: false,
          sheet: sheetName,
          dataRows: audit.dataRows,
          message: "Biometric mapping sheet already exists with the expected headers. No changes made."
        };
      }
      throw new Error(
        "No changes made. Existing " + sheetName + " sheet requires review. " +
        "Inspection status: " + audit.status +
        ". Missing headers: " + (audit.missingHeaders || []).join(", ") +
        ". Unexpected headers: " + (audit.unexpectedHeaders || []).join(", ") +
        ". Duplicate headers: " + (audit.duplicateHeaders || []).join(", ")
      );
    }

    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, expectedHeaders.length)
      .setFontWeight("bold")
      .setBackground("#182b49")
      .setFontColor("#ffffff");
    sheet.autoResizeColumns(1, expectedHeaders.length);

    return {
      ok: true,
      created: true,
      changed: true,
      sheet: sheetName,
      headers: expectedHeaders.slice(),
      message: "Created the Biometric_Mappings sheet. No existing STIKI records or sheets were changed."
    };
  } finally {
    lock.releaseLock();
  }
}
