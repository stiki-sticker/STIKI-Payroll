
/**
 * STIKI Payroll — Biometric Mapping Sheet Diagnostics
 *
 * Safe inspection only:
 * - Does not create sheets.
 * - Does not modify existing data.
 * - Checks whether Biometric_Mappings exists.
 * - Checks the required headers.
 */

function inspectBiometricMappingsSheet() {
  const sheetName = "Biometric_Mappings";

  const requiredHeaders = [
    "Mapping_ID",
    "Device_ID",
    "Biometric_User_ID",
    "Employee_ID",
    "Effective_From",
    "Effective_To",
    "Status",
    "Created_By",
    "Created_At",
    "Updated_By",
    "Updated_At"
  ];

  const result = {
    sheet: sheetName,
    status: "UNKNOWN",
    exists: false,
    missingHeaders: [],
    actualHeaders: []
  };

  try {
    const ss = getDatabase_();
    const sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      result.status = "MISSING";
      result.message = "Biometric_Mappings sheet does not exist.";
    } else {
      result.exists = true;

      const lastColumn = sheet.getLastColumn();

      result.actualHeaders = lastColumn > 0
        ? sheet.getRange(1, 1, 1, lastColumn)
            .getDisplayValues()[0]
            .map(h => String(h).trim())
        : [];

      result.missingHeaders = requiredHeaders.filter(
        header => !result.actualHeaders.includes(header)
      );

      result.status = result.missingHeaders.length === 0
        ? "READY"
        : "SCHEMA_MISMATCH";

      result.message = result.status === "READY"
        ? "Biometric_Mappings sheet is ready."
        : "Some required headers are missing.";
    }
  } catch (error) {
    result.status = "ERROR";
    result.message = error.message || String(error);
  }

  console.log(JSON.stringify(result, null, 2));
  Logger.log(JSON.stringify(result, null, 2));

  return result;
}

/**
 * Creates only the Biometric_Mappings sheet if it does not exist.
 *
 * Do not run until inspection confirms MISSING and creation
 * has been approved.
 */
function setupBiometricMappingsSheet() {
  const sheetName = "Biometric_Mappings";

  const headers = [
    "Mapping_ID",
    "Device_ID",
    "Biometric_User_ID",
    "Employee_ID",
    "Effective_From",
    "Effective_To",
    "Status",
    "Created_By",
    "Created_At",
    "Updated_By",
    "Updated_At"
  ];

  const ss = getDatabase_();
  let sheet = ss.getSheetByName(sheetName);

  if (sheet) {
    throw new Error(
      "Sheet already exists. No changes were made. Run inspectBiometricMappingsSheet() instead."
    );
  }

  sheet = ss.insertSheet(sheetName);
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.setFrozenRows(1);

  const result = {
    status: "CREATED",
    sheet: sheetName,
    headers: headers
  };

  console.log(JSON.stringify(result, null, 2));
  Logger.log(JSON.stringify(result, null, 2));

  return result;
}

function testBiometricMappingReadOnly() {
  const results = {
    diagnostic: "Biometric Mapping Read-Only Test",
    checks: []
  };

  try {
    const sheet = getSheet_(
      APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS
    );

    const map = getHeaderMap_(sheet);

    requireColumns_(map, [
      "Mapping_ID",
      "Device_ID",
      "Biometric_User_ID",
      "Employee_ID",
      "Effective_From",
      "Effective_To",
      "Status",
      "Created_By",
      "Created_At",
      "Updated_By",
      "Updated_At"
    ]);

    results.checks.push({
      check: "Mapping sheet structure",
      status: "PASS"
    });

    results.checks.push({
      check: "Mapping API handler exists",
      status:
        typeof handleBiometricMappingApiAction_ === "function"
          ? "PASS"
          : "FAIL"
    });

    results.overallStatus = results.checks.every(
      item => item.status === "PASS"
    ) ? "READY" : "FAILED";

  } catch (error) {
    results.overallStatus = "FAILED";
    results.error = error.message;
  }

  console.log(JSON.stringify(results, null, 2));

  return results;
}