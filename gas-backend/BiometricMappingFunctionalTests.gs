
/**
 * STIKI Payroll — Biometric Mapping Functional Test
 *
 * RUN ONLY IN THE COPIED TEST DATABASE.
 *
 * Tests:
 * 1. Find an active test employee.
 * 2. Create a uniquely identified biometric mapping.
 * 3. Reject a duplicate/overlapping assignment.
 * 4. Deactivate the test mapping.
 * 5. Verify mapping and audit records.
 *
 * SAFETY:
 * - Does not modify Employees, Payroll or Attendance.
 * - Does not delete mapping or audit records.
 * - Deactivates its own test mapping.
 * - Uses a synthetic test actor.
 *
 * IMPORTANT:
 * This tests internal business logic, not real session
 * authentication or the Cloudflare API route.
 */

function runBiometricMappingFunctionalTests() {
  const results = [];
  let createdMappingId = "";
  let testDeviceId = "";
  let testBiometricId = "";
  let testEmployeeId = "";
  let testActor = null;

  function record(name, passed, details) {
    results.push({
      test: name,
      status: passed ? "PASS" : "FAIL",
      details: details || ""
    });
  }

  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  function verify(name, callback) {
    try {
      const details = callback();
      record(name, true, details || "Verified");
      return true;
    } catch (error) {
      record(name, false, error.message || String(error));
      return false;
    }
  }

  function findMapping(mappingId) {
    const sheet = getSheet_(APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS);
    const map = getHeaderMap_(sheet);

    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(
          2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()
        ).getValues()
      : [];

    const matches = rows.filter(
      row => String(row[map.Mapping_ID] || "") === mappingId
    );

    return matches.length === 1
      ? { row: matches[0], map: map }
      : null;
  }

  function verifyAudit(action, mappingId) {
    const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
    const map = getHeaderMap_(sheet);

    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(
          2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()
        ).getValues()
      : [];

    return rows.some(row =>
      String(row[map.Entity_ID] || "") === mappingId &&
      String(row[map.Action] || "") === action
    );
  }

  try {
    // 1. Find an existing ACTIVE employee in the copied database.
    const employees = listBiometricMappingEmployees_();

    const employee = employees.find(
      item => String(item.status || "").toUpperCase() === "ACTIVE"
    );

    assert(
      employee,
      "No ACTIVE employee found. No test mapping was created."
    );

    testEmployeeId = employee.employeeId;

    record(
      "Active test employee",
      true,
      "Using existing employee ID: " + testEmployeeId
    );

    // 2. Generate unique test identifiers.
    const uniqueId = Utilities.getUuid().replace(/-/g, "").toUpperCase();

    testDeviceId = "STIKI_TEST_DEVICE_" + uniqueId.substring(0, 8);
    testBiometricId = "TEST_BIO_" + uniqueId.substring(0, 12);

    testActor = {
      userId: "STIKI_BIOMETRIC_TEST_HARNESS",
      role: "DEVELOPER"
    };

    const today = Utilities.formatDate(
      new Date(),
      APP_CONFIG.TIME_ZONE,
      "yyyy-MM-dd"
    );

    const effectiveFrom = biometricMappingAddDays_(today, 2);

    // 3. Create a future-effective test mapping.
    const saved = saveBiometricMapping_(testActor, {
      deviceId: testDeviceId,
      biometricUserId: testBiometricId,
      employeeId: testEmployeeId,
      effectiveFrom: effectiveFrom,
      effectiveTo: ""
    });

    createdMappingId = saved.mappingId;

    assert(createdMappingId, "Save did not return a Mapping_ID.");

    record(
      "Create biometric mapping",
      true,
      "Created test mapping: " + createdMappingId
    );

    // 4. Verify the mapping was saved correctly.
    verify("Verify saved mapping", function() {
      const found = findMapping(createdMappingId);

      assert(found, "Created mapping could not be found.");

      assert(
        String(found.row[found.map.Device_ID]) === testDeviceId,
        "Device ID does not match."
      );

      assert(
        String(found.row[found.map.Biometric_User_ID]) === testBiometricId,
        "Biometric ID does not match."
      );

      assert(
        String(found.row[found.map.Employee_ID]) === testEmployeeId,
        "Employee ID does not match."
      );

      assert(
        String(found.row[found.map.Status]).toUpperCase() === "ACTIVE",
        "New mapping is not ACTIVE."
      );

      return "Mapping fields and ACTIVE status verified.";
    });

    // 5. Verify duplicate/overlapping assignment is rejected.
    verify("Reject duplicate mapping", function() {
      let rejected = false;
      let errorMessage = "";

      try {
        saveBiometricMapping_(testActor, {
          deviceId: testDeviceId,
          biometricUserId: testBiometricId,
          employeeId: testEmployeeId,
          effectiveFrom: effectiveFrom,
          effectiveTo: ""
        });
      } catch (error) {
        rejected = true;
        errorMessage = error.message || String(error);
      }

      assert(
        rejected,
        "Duplicate mapping was unexpectedly accepted."
      );

      return "Duplicate rejected: " + errorMessage;
    });

    // 6. Verify creation audit evidence.
    verify("Verify creation audit log", function() {
      assert(
        verifyAudit("CREATE_BIOMETRIC_MAPPING", createdMappingId),
        "Creation audit entry was not found."
      );

      return "Creation audit entry found.";
    });

    // 7. Deactivate the test mapping.
    const deactivated = deactivateBiometricMapping_(testActor, {
      mappingId: createdMappingId
    });

    assert(
      deactivated.ok,
      "Deactivation did not return success."
    );

    record(
      "Deactivate test mapping",
      true,
      "Test mapping deactivated."
    );

    // 8. Verify final status.
    verify("Verify inactive status", function() {
      const found = findMapping(createdMappingId);

      assert(found, "Test mapping is missing.");

      assert(
        String(found.row[found.map.Status]).toUpperCase() === "INACTIVE",
        "Test mapping is not INACTIVE."
      );

      return "Mapping remains recorded with INACTIVE status.";
    });

    // 9. Verify deactivation audit evidence.
    verify("Verify deactivation audit log", function() {
      assert(
        verifyAudit("DEACTIVATE_BIOMETRIC_MAPPING", createdMappingId),
        "Deactivation audit entry was not found."
      );

      return "Deactivation audit entry found.";
    });

  } catch (error) {
    record(
      "Test execution",
      false,
      error.message || String(error)
    );

  } finally {
    // Safety cleanup: deactivate our own test mapping if necessary.
    // Never delete the mapping or its audit evidence.
    if (createdMappingId) {
      try {
        const found = findMapping(createdMappingId);

        if (
          found &&
          String(found.row[found.map.Status]).toUpperCase() === "ACTIVE"
        ) {
          deactivateBiometricMapping_(testActor, {
            mappingId: createdMappingId
          });

          record(
            "Safety cleanup",
            true,
            "Test mapping was deactivated."
          );
        }
      } catch (cleanupError) {
        record(
          "Safety cleanup",
          false,
          cleanupError.message || String(cleanupError)
        );
      }
    }
  }

  const passed = results.filter(
    item => item.status === "PASS"
  ).length;

  const failed = results.filter(
    item => item.status === "FAIL"
  ).length;

  const report = {
    diagnostic: "STIKI Biometric Mapping Functional Tests",
    database: "Copied test database",
    overallStatus: failed === 0 ? "READY" : "NEEDS_REVIEW",
    passed: passed,
    failed: failed,
    testDeviceId: testDeviceId,
    testBiometricId: testBiometricId,
    testEmployeeId: testEmployeeId,
    testMappingId: createdMappingId,
    results: results,
    note: "Test mapping and audit records are retained. No employee, payroll or attendance records were modified."
  };

  console.log(JSON.stringify(report, null, 2));
  Logger.log(JSON.stringify(report, null, 2));

  return report;
}
