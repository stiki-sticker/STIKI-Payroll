
/**
 * STIKI Payroll - Account Generation Security Tests
 *
 * Tests that validateSession_ rejects a session whose generation
 * does not match the current active user's generation.
 *
 * Uses one temporary synthetic Sessions row.
 * Does not modify Users, Employees, or Payroll records.
 *
 * Logs explicit PASS / FAIL results in the Apps Script execution log.
 */

function testStaleSessionGenerationRejection() {
  const lock = LockService.getScriptLock();

  let testSessionId = "";
  let testTokenHash = "";
  let testRowCreated = false;
  let testPassed = false;
  let cleanupStatus = "NOT_REQUIRED";
  let testUserId = "";
  let testError = null;
  let cleanupError = null;

  lock.waitLock(30000);

  try {
    console.log("START: Stale account-generation security test.");

    // 1. Find an active account with a valid generation.
    const usersSheet = getUsersSheet_();
    const usersMap = getHeaderMap_(usersSheet);

    requireColumns_(usersMap, [
      "User_ID",
      "Account_Generation"
    ]);

    const users = usersSheet.getDataRange().getValues();
    let testUser = null;

    for (let i = 1; i < users.length; i++) {
      const userId = String(
        users[i][usersMap.User_ID] || ""
      ).trim();

      const generation = String(
        users[i][usersMap.Account_Generation] || ""
      ).trim();

      if (!userId || !generation) continue;

      const user = getUserById_(userId);

      if (
        user &&
        user.status === APP_CONFIG.ACCOUNT_STATUS.ACTIVE &&
        user.accountGeneration === generation
      ) {
        testUser = user;
        break;
      }
    }

    if (!testUser) {
      throw new Error(
        "No active account with a valid generation was found."
      );
    }

    testUserId = testUser.userId;

    console.log(
      "TEST ACCOUNT FOUND: " + testUserId
    );

    // 2. Validate the Sessions sheet structure.
    const sessionsSheet = getSheet_(
      APP_CONFIG.SHEETS.SESSIONS
    );

    const sessionsMap = getHeaderMap_(sessionsSheet);

    requireColumns_(sessionsMap, [
      "Session_ID",
      "Token_Hash",
      "User_ID",
      "Created_At",
      "Expires_At",
      "Revoked_At",
      "Account_Generation"
    ]);

    // 3. Create a synthetic session with the wrong generation.
    const syntheticToken =
      "STIKI-STALE-TEST-" + Utilities.getUuid();

    testTokenHash = hashSessionToken_(syntheticToken);
    testSessionId = Utilities.getUuid();

    const wrongGeneration =
      "STALE-TEST-" + Utilities.getUuid();

    const now = new Date();

    const expiresAt = new Date(
      now.getTime() + 60 * 60 * 1000
    );

    const row = new Array(
      sessionsSheet.getLastColumn()
    ).fill("");

    row[sessionsMap.Session_ID] = testSessionId;
    row[sessionsMap.Token_Hash] = testTokenHash;
    row[sessionsMap.User_ID] = testUser.userId;
    row[sessionsMap.Created_At] = now;
    row[sessionsMap.Expires_At] = expiresAt;
    row[sessionsMap.Revoked_At] = "";
    row[sessionsMap.Account_Generation] = wrongGeneration;

    sessionsSheet.appendRow(row);
    testRowCreated = true;

    SpreadsheetApp.flush();

    console.log(
      "SYNTHETIC SESSION CREATED: Wrong generation assigned."
    );

    // 4. Run the actual production validator.
    const validationResult = validateSession_(
      syntheticToken
    );

    console.log(
      "VALIDATION RESULT: " +
      (validationResult === null ? "REJECTED" : "ACCEPTED")
    );

    if (validationResult !== null) {
      throw new Error(
        "SECURITY FAILURE: A stale-generation session was accepted."
      );
    }

    testPassed = true;

  } catch (error) {
    testError = error;

  } finally {
    // 5. Remove only the synthetic test row.
    if (testRowCreated && testSessionId) {
      try {
        const sessionsSheet = getSheet_(
          APP_CONFIG.SHEETS.SESSIONS
        );

        const sessionsMap = getHeaderMap_(sessionsSheet);
        const lastRow = sessionsSheet.getLastRow();

        let matchingRow = 0;

        if (lastRow >= 2) {
          const values = sessionsSheet.getRange(
            2,
            1,
            lastRow - 1,
            sessionsSheet.getLastColumn()
          ).getValues();

          for (let i = values.length - 1; i >= 0; i--) {
            if (
              String(
                values[i][sessionsMap.Session_ID] || ""
              ).trim() === testSessionId &&
              String(
                values[i][sessionsMap.Token_Hash] || ""
              ).trim() === testTokenHash
            ) {
              matchingRow = i + 2;
              break;
            }
          }
        }

        if (matchingRow) {
          sessionsSheet.deleteRow(matchingRow);
          SpreadsheetApp.flush();
        }

        // Verify that the synthetic row is gone.
        const verifyLastRow = sessionsSheet.getLastRow();
        let rowStillExists = false;

        if (verifyLastRow >= 2) {
          const verifyValues = sessionsSheet.getRange(
            2,
            1,
            verifyLastRow - 1,
            sessionsSheet.getLastColumn()
          ).getValues();

          rowStillExists = verifyValues.some(function(row) {
            return (
              String(
                row[sessionsMap.Session_ID] || ""
              ).trim() === testSessionId &&
              String(
                row[sessionsMap.Token_Hash] || ""
              ).trim() === testTokenHash
            );
          });
        }

        if (rowStillExists) {
          throw new Error(
            "Synthetic session row still exists after deletion."
          );
        }

        cleanupStatus = "DELETED_AND_VERIFIED";

      } catch (error) {
        cleanupError = error;

        // Fallback: revoke the exact synthetic row.
        try {
          const sessionsSheet = getSheet_(
            APP_CONFIG.SHEETS.SESSIONS
          );

          const sessionsMap = getHeaderMap_(sessionsSheet);
          const lastRow = sessionsSheet.getLastRow();

          let revoked = false;

          if (lastRow >= 2) {
            const values = sessionsSheet.getRange(
              2,
              1,
              lastRow - 1,
              sessionsSheet.getLastColumn()
            ).getValues();

            for (let i = values.length - 1; i >= 0; i--) {
              if (
                String(
                  values[i][sessionsMap.Session_ID] || ""
                ).trim() === testSessionId &&
                String(
                  values[i][sessionsMap.Token_Hash] || ""
                ).trim() === testTokenHash
              ) {
                sessionsSheet.getRange(
                  i + 2,
                  sessionsMap.Revoked_At + 1
                ).setValue(new Date());

                revoked = true;
                break;
              }
            }
          }

          SpreadsheetApp.flush();

          cleanupStatus = revoked
            ? "REVOKED_BUT_NOT_DELETED"
            : "ROW_NOT_FOUND_DURING_FALLBACK";

        } catch (fallbackError) {
          cleanupStatus = "CRITICAL_CLEANUP_FAILURE";

          console.error(
            "CRITICAL: Synthetic session cleanup failed.",
            fallbackError
          );
        }
      }
    }

    lock.releaseLock();
  }

  // 6. Explicitly log the final outcome.
  console.log("========================================");
  console.log("STIKI SECURITY TEST RESULT");
  console.log("Test: Stale account-generation rejection");
  console.log("Tested User ID: " + (testUserId || "NOT FOUND"));
  console.log("Security Assertion: " + (testPassed ? "PASS" : "FAIL"));
  console.log("Cleanup Status: " + cleanupStatus);
  console.log("Real Users Modified: NO");
  console.log("Real Employees Modified: NO");
  console.log("Real Payroll Records Modified: NO");

  if (testError) {
    console.error("TEST ERROR: " + testError.message);
  }

  if (cleanupError) {
    console.error("CLEANUP ERROR: " + cleanupError.message);
  }

  const overallPassed =
    testPassed &&
    cleanupStatus === "DELETED_AND_VERIFIED" &&
    !testError &&
    !cleanupError;

  console.log(
    "OVERALL RESULT: " + (overallPassed ? "PASS" : "FAIL")
  );

  console.log("========================================");

  if (!overallPassed) {
    throw new Error(
      "STIKI security test did not fully pass. " +
      "Review the execution log and cleanup status."
    );
  }

  return {
    ok: true,
    result: "PASS",
    testedUserId: testUserId,
    cleanupStatus: cleanupStatus,
    realAccountRecordsModified: false
  };
}
