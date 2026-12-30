
/**
 * STIKI Payroll — Biometric Mapping Backend Diagnostics
 *
 * READ-ONLY:
 * - Does not create or modify sheets.
 * - Does not create biometric mappings.
 * - Does not modify employees or audit logs.
 * - Checks required functions, configuration and sheet headers.
 */

function runBiometricMappingDiagnostics() {
  const checks = [];

  function check(name, passed, details) {
    checks.push({
      check: name,
      status: passed ? "PASS" : "FAIL",
      details: details || ""
    });
  }

  try {
    const ss = getDatabase_();

    check(
      "Database connection",
      !!ss,
      ss ? ss.getName() : "Database unavailable"
    );

    const sheetName =
      APP_CONFIG &&
      APP_CONFIG.SHEETS &&
      APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS;

    check(
      "Biometric mapping configuration",
      sheetName === "Biometric_Mappings",
      String(sheetName || "Configuration missing")
    );

    const sheet = ss.getSheetByName("Biometric_Mappings");

    check(
      "Biometric_Mappings sheet",
      !!sheet,
      sheet ? "Sheet exists" : "Sheet missing"
    );

    if (sheet) {
      const expected = [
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

      const actual = sheet.getRange(
        1, 1, 1, sheet.getLastColumn()
      ).getDisplayValues()[0].map(String);

      const missing = expected.filter(
        header => !actual.includes(header)
      );

      check(
        "Biometric mapping headers",
        missing.length === 0,
        missing.length
          ? "Missing: " + missing.join(", ")
          : "All 11 headers present"
      );
    }

    const requiredFunctions = [
      "handleBiometricMappingApiAction_",
      "listBiometricMappings_",
      "listBiometricMappingEmployees_",
      "saveBiometricMapping_",
      "deactivateBiometricMapping_",
      "handleAuditApiAction_",
      "requireAuthenticatedUser_",
      "requireAdminOrDeveloper_",
      "writeAuditLog_",
      "getSheet_",
      "getHeaderMap_",
      "requireColumns_"
    ];

    requiredFunctions.forEach(name => {
      const available =
        typeof globalThis[name] === "function";

      check(
        "Function: " + name,
        available,
        available ? "Available" : "Not found"
      );
    });

    const apiConfigAvailable =
      typeof APP_CONFIG === "object" &&
      !!APP_CONFIG.SHEETS;

    check(
      "APP_CONFIG",
      apiConfigAvailable,
      apiConfigAvailable ? "Available" : "Missing"
    );

    const passed = checks.filter(
      item => item.status === "PASS"
    ).length;

    const failed = checks.filter(
      item => item.status === "FAIL"
    ).length;

    const result = {
      diagnostic: "STIKI Biometric Mapping Backend",
      overallStatus: failed === 0 ? "READY" : "NEEDS_REVIEW",
      passed: passed,
      failed: failed,
      checks: checks
    };

    console.log(JSON.stringify(result, null, 2));
    Logger.log(JSON.stringify(result, null, 2));

    return result;

  } catch (error) {
    const result = {
      diagnostic: "STIKI Biometric Mapping Backend",
      overallStatus: "ERROR",
      message: error.message || String(error)
    };

    console.log(JSON.stringify(result, null, 2));
    Logger.log(JSON.stringify(result, null, 2));

    return result;
  }
}
