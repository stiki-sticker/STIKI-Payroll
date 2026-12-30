/**
 * STIKI Payroll - Controlled Deleted Accounts Archive Test Harness
 *
 * PURPOSE
 * Safely tests the EMP-003 / STIKI-0003 lifecycle + archive snapshot flow.
 *
 * This file adds NO API route, trigger, or permanent-deletion capability.
 * It does NOT delete employee rows, user rows, Firebase identities, payroll,
 * attendance, or sessions. It DOES revoke STIKI-0003's active sessions during
 * deactivation; the account will need a fresh login after restoration.
 *
 * RUN ORDER
 * 1. Run getDeletedAccountsArchiveTestPreflight() - READ ONLY.
 * 2. Review its execution log and require every check to pass.
 * 3. Run runDeletedAccountsArchiveControlledTest() - writes lifecycle statuses,
 *    audit entries, one verified archive snapshot, and an archive access log.
 *
 * The runner restores the employee/account to ACTIVE in its cleanup path.
 * If cleanup itself fails, it reports the exact current state for manual repair.
 */

const DELETED_ARCHIVE_TEST_CONFIG = Object.freeze({
  EMPLOYEE_ID: "EMP-003",
  USER_ID: "STIKI-0003",
  ACTOR_USER_ID: "STIKI-0001",
  ACTOR_ROLE: "DEVELOPER",
  EMAIL: "personaljuanlloydkhristian@gmail.com",
  FIREBASE_UID: "eBFgk1Qmwmb0qp84tC86bOKJoIn2",
  ACCOUNT_GENERATION: "33f06344-cfdc-4b5e-abb5-22e722d734b2",
  CONFIRMATION: "RUN EMP-003 ARCHIVE SNAPSHOT TEST"
});

/**
 * READ-ONLY preflight. Run this first.
 * It checks exact employee/account linkage, active statuses, identity values,
 * Developer authorization, archive configuration, and duplicate-snapshot risk.
 */
function getDeletedAccountsArchiveTestPreflight() {
  const cfg = DELETED_ARCHIVE_TEST_CONFIG;
  const report = {
    ok: false,
    readOnly: true,
    employeeId: cfg.EMPLOYEE_ID,
    userId: cfg.USER_ID,
    checks: {},
    errors: []
  };

  try {
    const actor = requireDeveloper_({
      userId: cfg.ACTOR_USER_ID,
      role: cfg.ACTOR_ROLE
    });
    report.checks.developerActorActive = Boolean(
      actor && actor.userId === cfg.ACTOR_USER_ID &&
      normalizeRole_(actor.role) === cfg.ACTOR_ROLE
    );

    const state = deletedArchiveTestReadSourceState_();
    // The source-state reader only returns after both row-count checks pass.
    report.checks.employeeFoundExactlyOnce = state.employeeFoundExactlyOnce === true;
    report.checks.userFoundExactlyOnce = state.userFoundExactlyOnce === true;
    report.checks.employeeIdMatches = state.employeeId === cfg.EMPLOYEE_ID;
    report.checks.userIdMatches = state.userId === cfg.USER_ID;
    report.checks.accountRoleIsEmployee = state.role === "EMPLOYEE";
    report.checks.employeeIsActive = state.employeeStatus === "ACTIVE";
    report.checks.accountIsActive = state.accountStatus === "ACTIVE";
    report.checks.emailMatchesExpected = state.email.toLowerCase() === cfg.EMAIL;
    report.checks.firebaseUidMatchesExpected = state.firebaseUid === cfg.FIREBASE_UID;
    report.checks.accountGenerationMatchesExpected =
      state.accountGeneration === cfg.ACCOUNT_GENERATION;
    report.checks.employeeNotPermanentlyDeleted = !state.permanentlyDeleted;

    const archiveStatus = getDeletedAccountsArchiveStatus();
    report.checks.archiveReady = Boolean(
      archiveStatus && archiveStatus.ok && archiveStatus.readyForSnapshots &&
      archiveStatus.propertyMatchesExpectedArchive &&
      archiveStatus.idsAreDistinct
    );

    const archive = openVerifiedDeletedAccountsArchive_();
    const profileSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET
    );
    report.checks.noPriorSnapshotForEmployee =
      !deletedArchiveHasValue_(profileSheet, "Employee_ID", cfg.EMPLOYEE_ID);

    report.ok = Object.keys(report.checks).every(key => report.checks[key] === true);
    if (!report.ok) report.errors.push(
      "Preflight failed. Do not run the controlled test; inspect the failed checks."
    );
  } catch (error) {
    report.errors.push(deletedArchiveTestErrorText_(error));
  }

  Logger.log("STIKI ARCHIVE TEST PREFLIGHT");
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/**
 * Controlled write test. Requires the exact confirmation phrase in source.
 * It deactivates, archives, snapshots, restores to INACTIVE, then reactivates.
 * A cleanup pass attempts to return any intermediate lifecycle state to ACTIVE.
 */
function runDeletedAccountsArchiveControlledTest() {
  const cfg = DELETED_ARCHIVE_TEST_CONFIG;
  if (cfg.CONFIRMATION !== "RUN EMP-003 ARCHIVE SNAPSHOT TEST") {
    throw new Error("Confirmation guard mismatch. No changes were made.");
  }

  const preflight = getDeletedAccountsArchiveTestPreflight();
  if (!preflight.ok) {
    throw new Error("Preflight did not pass. No lifecycle changes were made.");
  }

  const actorRecord = requireDeveloper_({
    userId: cfg.ACTOR_USER_ID,
    role: cfg.ACTOR_ROLE
  });
  const actor = {
    userId: actorRecord.userId,
    role: normalizeRole_(actorRecord.role)
  };

  const before = deletedArchiveTestReadSourceState_();
  let snapshotResult = null;
  let primaryError = "";
  let cleanupError = "";

  try {
    updateEmployeeLifecycle_(actor, cfg.EMPLOYEE_ID, "DEACTIVATE");
    deletedArchiveTestAssertStatuses_("INACTIVE", "INACTIVE");

    updateEmployeeLifecycle_(actor, cfg.EMPLOYEE_ID, "ARCHIVE");
    deletedArchiveTestAssertStatuses_("ARCHIVED", "INACTIVE");

    snapshotResult = createDeletedAccountArchiveSnapshot_(
      actor,
      cfg.EMPLOYEE_ID,
      "STIKI-ARCHIVE-TEST-" + Utilities.getUuid()
    );
    if (!snapshotResult || snapshotResult.ok !== true ||
        snapshotResult.verificationStatus !== "VERIFIED") {
      throw new Error("Archive snapshot did not return VERIFIED.");
    }

    updateEmployeeLifecycle_(actor, cfg.EMPLOYEE_ID, "RESTORE");
    deletedArchiveTestAssertStatuses_("INACTIVE", "INACTIVE");

    updateEmployeeLifecycle_(actor, cfg.EMPLOYEE_ID, "REACTIVATE");
    deletedArchiveTestAssertStatuses_("ACTIVE", "ACTIVE");
  } catch (error) {
    primaryError = deletedArchiveTestErrorText_(error);
  } finally {
    try {
      deletedArchiveTestRestoreActive_(actor);
    } catch (error) {
      cleanupError = deletedArchiveTestErrorText_(error);
    }
  }

  const after = deletedArchiveTestReadSourceState_();
  const identityUnchanged = Boolean(
    after.employeeId === before.employeeId &&
    after.userId === before.userId &&
    after.email === before.email &&
    after.firebaseUid === before.firebaseUid &&
    after.accountGeneration === before.accountGeneration
  );
  const restoredActive = after.employeeStatus === "ACTIVE" &&
    after.accountStatus === "ACTIVE";

  const result = {
    ok: !primaryError && !cleanupError && restoredActive &&
      identityUnchanged && Boolean(snapshotResult && snapshotResult.verificationStatus === "VERIFIED"),
    employeeId: cfg.EMPLOYEE_ID,
    userId: cfg.USER_ID,
    snapshot: snapshotResult ? {
      verificationStatus: snapshotResult.verificationStatus,
      archiveRecordId: snapshotResult.archiveRecordId,
      deletionJobId: snapshotResult.deletionJobId,
      archiveSpreadsheetId: snapshotResult.archiveSpreadsheetId,
      profileRow: snapshotResult.profileRow
    } : null,
    finalEmployeeStatus: after.employeeStatus,
    finalAccountStatus: after.accountStatus,
    firebaseUidUnchanged: after.firebaseUid === before.firebaseUid,
    emailUnchanged: after.email === before.email,
    accountGenerationUnchanged:
      after.accountGeneration === before.accountGeneration,
    identityUnchanged: identityUnchanged,
    sessionsWereRevokedByDeactivation: true,
    freshLoginRequired: true,
    payrollOrAttendanceChanged: false,
    firebaseIdentityDeleted: false,
    sourceRowsDeleted: false,
    primaryError: primaryError,
    cleanupError: cleanupError
  };

  Logger.log("STIKI CONTROLLED ARCHIVE TEST RESULT");
  Logger.log(JSON.stringify(result, null, 2));

  if (!result.ok) {
    throw new Error(
      "Controlled archive test did not fully pass. Check the result above; " +
      "do not retry until the reported state and archive row are reviewed."
    );
  }
  return result;
}

/** Reads exactly one employee and one linked user row; never logs secret fields. */
function deletedArchiveTestReadSourceState_() {
  const cfg = DELETED_ARCHIVE_TEST_CONFIG;
  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);
  requireColumns_(employeeMap, [
    "Employee_ID", "Status", "Email", "Permanently_Deleted_At"
  ]);

  const userSheet = getSheet_(APP_CONFIG.SHEETS.USERS);
  const userMap = getHeaderMap_(userSheet);
  requireColumns_(userMap, [
    "User_ID", "Employee_ID", "Role", "Status",
    "Account_Generation", "Firebase_UID"
  ]);

  const employeeMatches = deletedArchiveTestFindRows_(
    employeeSheet, employeeMap, "Employee_ID", cfg.EMPLOYEE_ID
  );
  const userMatches = deletedArchiveTestFindRows_(
    userSheet, userMap, "Employee_ID", cfg.EMPLOYEE_ID
  );

  if (employeeMatches.length !== 1) {
    throw new Error("Expected exactly one EMP-003 employee row; found " +
      employeeMatches.length + ".");
  }
  if (userMatches.length !== 1) {
    throw new Error("Expected exactly one linked EMP-003 user row; found " +
      userMatches.length + ".");
  }

  const employee = employeeMatches[0];
  const user = userMatches[0];
  const email = String(
    employee[employeeMap.Email] ||
    (userMap.Email !== undefined ? user[userMap.Email] : "") ||
    (userMap.Google_Email !== undefined ? user[userMap.Google_Email] : "") ||
    ""
  ).trim().toLowerCase();

  return {
    // These flags are true only because the function throws unless each
    // corresponding lookup returned exactly one row.
    employeeFoundExactlyOnce: employeeMatches.length === 1,
    userFoundExactlyOnce: userMatches.length === 1,
    employeeId: normalizeEmployeeId_(employee[employeeMap.Employee_ID]),
    userId: String(user[userMap.User_ID] || "").trim(),
    role: normalizeRole_(user[userMap.Role]),
    employeeStatus: normalizeStatus_(employee[employeeMap.Status]),
    accountStatus: normalizeStatus_(user[userMap.Status]),
    email: email,
    firebaseUid: String(user[userMap.Firebase_UID] || "").trim(),
    accountGeneration: String(user[userMap.Account_Generation] || "").trim(),
    permanentlyDeleted: Boolean(employee[employeeMap.Permanently_Deleted_At])
  };
}

function deletedArchiveTestFindRows_(sheet, map, key, expectedValue) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const matches = [];
  values.forEach(row => {
    if (String(row[map[key]] || "").trim().toUpperCase() ===
        String(expectedValue || "").trim().toUpperCase()) {
      matches.push(row);
    }
  });
  return matches;
}

function deletedArchiveTestAssertStatuses_(employeeStatus, accountStatus) {
  const state = deletedArchiveTestReadSourceState_();
  if (state.employeeStatus !== employeeStatus ||
      state.accountStatus !== accountStatus) {
    throw new Error(
      "Lifecycle status verification failed. Employee=" +
      state.employeeStatus + ", account=" + state.accountStatus + "."
    );
  }
}

/** Best-effort cleanup. Only known lifecycle transitions are used. */
function deletedArchiveTestRestoreActive_(actor) {
  let state = deletedArchiveTestReadSourceState_();
  if (state.employeeStatus === "ACTIVE" && state.accountStatus === "ACTIVE") return;

  if (state.employeeStatus === "ARCHIVED" && state.accountStatus === "INACTIVE") {
    updateEmployeeLifecycle_(actor, DELETED_ARCHIVE_TEST_CONFIG.EMPLOYEE_ID, "RESTORE");
    state = deletedArchiveTestReadSourceState_();
  }

  if (state.employeeStatus === "INACTIVE" && state.accountStatus === "INACTIVE") {
    updateEmployeeLifecycle_(actor, DELETED_ARCHIVE_TEST_CONFIG.EMPLOYEE_ID, "REACTIVATE");
    state = deletedArchiveTestReadSourceState_();
  }

  if (state.employeeStatus !== "ACTIVE" || state.accountStatus !== "ACTIVE") {
    throw new Error(
      "Automatic restoration did not reach ACTIVE/ACTIVE. Current employee=" +
      state.employeeStatus + ", account=" + state.accountStatus + "."
    );
  }
}

function deletedArchiveTestErrorText_(error) {
  return String(error && error.message ? error.message : error);
}

/**
 * DUPLICATE PROTECTION TEST
 *
 * Uses the already-verified EMP-003 snapshot created by the controlled test.
 * READ-ONLY FIRST:
 *   getDeletedAccountsArchiveDuplicateTestPreflight()
 *
 * CONTROLLED TEST (only after preflight passes):
 *   runDeletedAccountsArchiveDuplicateProtectionTest()
 *
 * The controlled test temporarily deactivates and archives EMP-003, attempts
 * another snapshot with a fresh Deletion_Job_ID, expects the Employee_ID
 * duplicate guard to reject it, and restores the employee/account to ACTIVE.
 * It does not delete archive rows, source rows, Firebase identities, payroll,
 * attendance, or sessions. Deactivation revokes active sessions; a fresh login
 * will be required afterward.
 */
function getDeletedAccountsArchiveDuplicateTestPreflight() {
  const cfg = DELETED_ARCHIVE_TEST_CONFIG;
  const report = {
    ok: false,
    readOnly: true,
    employeeId: cfg.EMPLOYEE_ID,
    userId: cfg.USER_ID,
    existingArchiveRecordId: "d44145a5-d5e6-4921-8eb9-bf6b315d0152",
    checks: {},
    errors: []
  };

  try {
    const actor = requireDeveloper_({
      userId: cfg.ACTOR_USER_ID,
      role: cfg.ACTOR_ROLE
    });
    report.checks.developerActorActive = Boolean(
      actor && actor.userId === cfg.ACTOR_USER_ID &&
      normalizeRole_(actor.role) === "DEVELOPER"
    );

    const state = deletedArchiveTestReadSourceState_();
    report.checks.employeeFoundExactlyOnce = state.employeeFoundExactlyOnce === true;
    report.checks.userFoundExactlyOnce = state.userFoundExactlyOnce === true;
    report.checks.employeeIdMatches = state.employeeId === cfg.EMPLOYEE_ID;
    report.checks.userIdMatches = state.userId === cfg.USER_ID;
    report.checks.employeeIsActive = state.employeeStatus === "ACTIVE";
    report.checks.accountIsActive = state.accountStatus === "ACTIVE";
    report.checks.accountRoleIsEmployee = state.role === "EMPLOYEE";
    report.checks.emailMatchesExpected = state.email.toLowerCase() === cfg.EMAIL;
    report.checks.firebaseUidMatchesExpected = state.firebaseUid === cfg.FIREBASE_UID;
    report.checks.accountGenerationMatchesExpected =
      state.accountGeneration === cfg.ACCOUNT_GENERATION;
    report.checks.employeeNotPermanentlyDeleted = !state.permanentlyDeleted;

    const archiveStatus = getDeletedAccountsArchiveStatus();
    report.checks.archiveReady = Boolean(
      archiveStatus && archiveStatus.ok && archiveStatus.readyForSnapshots &&
      archiveStatus.propertyMatchesExpectedArchive && archiveStatus.idsAreDistinct
    );

    const archive = openVerifiedDeletedAccountsArchive_();
    const profileSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET
    );
    const existing = deletedArchiveFindUniqueRecord_(
      profileSheet, "Employee_ID", cfg.EMPLOYEE_ID
    );
    report.checks.existingSnapshotFound = Boolean(existing);
    report.checks.existingSnapshotRecordIdMatches = Boolean(
      existing && String(existing.values[existing.map.Archive_Record_ID] || "").trim() ===
        report.existingArchiveRecordId
    );
    report.checks.existingSnapshotVerified = Boolean(
      existing && String(existing.values[existing.map.Verification_Status] || "").trim() ===
        "VERIFIED"
    );
    report.checks.exactlyOneSnapshotExists =
      deletedArchiveDuplicateTestCountEmployeeSnapshots_(profileSheet, cfg.EMPLOYEE_ID) === 1;

    report.ok = Object.keys(report.checks).every(k => report.checks[k] === true);
    if (!report.ok) {
      report.errors.push(
        "Preflight failed. Do not run the duplicate test; inspect the failed checks."
      );
    }
  } catch (error) {
    report.errors.push(deletedArchiveTestErrorText_(error));
  }

  Logger.log("STIKI ARCHIVE DUPLICATE TEST PREFLIGHT");
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

function runDeletedAccountsArchiveDuplicateProtectionTest() {
  const cfg = DELETED_ARCHIVE_TEST_CONFIG;
  const preflight = getDeletedAccountsArchiveDuplicateTestPreflight();
  if (!preflight.ok) {
    throw new Error("Duplicate-test preflight did not pass. No lifecycle changes were made.");
  }

  const actorRecord = requireDeveloper_({
    userId: cfg.ACTOR_USER_ID,
    role: cfg.ACTOR_ROLE
  });
  const actor = {
    userId: actorRecord.userId,
    role: normalizeRole_(actorRecord.role)
  };

  const archive = openVerifiedDeletedAccountsArchive_();
  const profileSheet = archive.getSheetByName(
    DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET
  );
  const originalSnapshot = deletedArchiveFindUniqueRecord_(
    profileSheet, "Employee_ID", cfg.EMPLOYEE_ID
  );
  const originalRecordId = String(
    originalSnapshot.values[originalSnapshot.map.Archive_Record_ID] || ""
  ).trim();
  const countBefore = deletedArchiveDuplicateTestCountEmployeeSnapshots_(
    profileSheet, cfg.EMPLOYEE_ID
  );

  let duplicateRejected = false;
  let duplicateError = "";
  let primaryError = "";
  let cleanupError = "";

  try {
    updateEmployeeLifecycle_(actor, cfg.EMPLOYEE_ID, "DEACTIVATE");
    deletedArchiveTestAssertStatuses_("INACTIVE", "INACTIVE");

    updateEmployeeLifecycle_(actor, cfg.EMPLOYEE_ID, "ARCHIVE");
    deletedArchiveTestAssertStatuses_("ARCHIVED", "INACTIVE");

    try {
      createDeletedAccountArchiveSnapshot_(
        actor,
        cfg.EMPLOYEE_ID,
        "STIKI-DUPLICATE-TEST-" + Utilities.getUuid()
      );
    } catch (error) {
      duplicateError = deletedArchiveTestErrorText_(error);
      duplicateRejected = duplicateError.indexOf(
        "An archive snapshot already exists for this Employee ID or Deletion Job ID."
      ) !== -1;
      if (!duplicateRejected) throw error;
    }

    if (!duplicateRejected) {
      throw new Error(
        "Duplicate snapshot attempt was not rejected. Do not retry; inspect the archive immediately."
      );
    }
  } catch (error) {
    primaryError = deletedArchiveTestErrorText_(error);
  } finally {
    try {
      deletedArchiveTestRestoreActive_(actor);
    } catch (error) {
      cleanupError = deletedArchiveTestErrorText_(error);
    }
  }

  const finalState = deletedArchiveTestReadSourceState_();
  const countAfter = deletedArchiveDuplicateTestCountEmployeeSnapshots_(
    profileSheet, cfg.EMPLOYEE_ID
  );
  let finalRecordId = "";
  if (countAfter === 1) {
    const finalSnapshot = deletedArchiveFindUniqueRecord_(
      profileSheet, "Employee_ID", cfg.EMPLOYEE_ID
    );
    finalRecordId = finalSnapshot
      ? String(finalSnapshot.values[finalSnapshot.map.Archive_Record_ID] || "").trim()
      : "";
  }
  const restoredActive = finalState.employeeStatus === "ACTIVE" &&
    finalState.accountStatus === "ACTIVE";
  const originalSnapshotPreserved = countAfter === countBefore &&
    countAfter === 1 && finalRecordId === originalRecordId;

  const result = {
    ok: !primaryError && !cleanupError && duplicateRejected && restoredActive &&
      originalSnapshotPreserved,
    employeeId: cfg.EMPLOYEE_ID,
    userId: cfg.USER_ID,
    duplicateRejected: duplicateRejected,
    duplicateError: duplicateError,
    snapshotCountBefore: countBefore,
    snapshotCountAfter: countAfter,
    originalArchiveRecordId: originalRecordId,
    finalArchiveRecordId: finalRecordId,
    originalSnapshotPreserved: originalSnapshotPreserved,
    finalEmployeeStatus: finalState.employeeStatus,
    finalAccountStatus: finalState.accountStatus,
    sessionsWereRevokedByDeactivation: true,
    freshLoginRequired: true,
    sourceRowsDeleted: false,
    firebaseIdentityDeleted: false,
    payrollOrAttendanceChanged: false,
    primaryError: primaryError,
    cleanupError: cleanupError
  };

  Logger.log("STIKI ARCHIVE DUPLICATE PROTECTION TEST RESULT");
  Logger.log(JSON.stringify(result, null, 2));

  if (!result.ok) {
    throw new Error(
      "Duplicate protection test did not fully pass. Review the result and current account/archive state; do not retry automatically."
    );
  }
  return result;
}

function deletedArchiveDuplicateTestCountEmployeeSnapshots_(sheet, employeeId) {
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID"]);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const target = String(employeeId || "").trim().toUpperCase();
  return values.filter(row =>
    String(row[map.Employee_ID] || "").trim().toUpperCase() === target
  ).length;
}



/**
 * READ-ONLY ACCOUNT / EMPLOYEE / FIREBASE IDENTITY INTEGRITY AUDIT
 *
 * Run: getAccountIdentityIntegrityAudit()
 *
 * Reads only the Employees and Users sheets. It does not call Firebase,
 * create/delete identities, change rows, revoke sessions, or write audit logs.
 * Output intentionally masks email addresses and Firebase UIDs.
 */
function getAccountIdentityIntegrityAudit() {
  const report = {
    ok: false,
    readOnly: true,
    generatedAt: new Date().toISOString(),
    scope: ["Employees", "Users"],
    counts: {},
    findings: {
      duplicateEmployeeIds: [],
      duplicateEmployeeEmails: [],
      duplicateUserIds: [],
      duplicateUserEmails: [],
      duplicateFirebaseUids: [],
      employeesWithoutExactlyOneAccount: [],
      accountsWithoutExactlyOneEmployee: [],
      employeeAccountEmailMismatches: [],
      userEmailFieldMismatches: [],
      archivedOrInactiveAccountsWithFirebaseIdentity: [],
      permanentlyDeletedEmployeesWithLinkedAccounts: [],
      accountsMissingFirebaseUid: [],
      accountsMissingAccountGeneration: []
    },
    errors: []
  };

  try {
    const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
    const userSheet = getUsersSheet_();
    const employeeMap = getHeaderMap_(employeeSheet);
    const userMap = getHeaderMap_(userSheet);

    requireColumns_(employeeMap, [
      "Employee_ID", "Email", "Status", "Permanently_Deleted_At"
    ]);
    requireColumns_(userMap, [
      "User_ID", "Employee_ID", "Role", "Status",
      "Firebase_UID", "Account_Generation"
    ]);

    const employeeLastRow = employeeSheet.getLastRow();
    const userLastRow = userSheet.getLastRow();
    const employeeRows = employeeLastRow >= 2
      ? employeeSheet.getRange(2, 1, employeeLastRow - 1, employeeSheet.getLastColumn()).getValues()
      : [];
    const userRows = userLastRow >= 2
      ? userSheet.getRange(2, 1, userLastRow - 1, userSheet.getLastColumn()).getValues()
      : [];

    const employeeById = Object.create(null);
    const employeeByEmail = Object.create(null);
    const userById = Object.create(null);
    const userByEmployeeId = Object.create(null);
    const userByEmail = Object.create(null);
    const userByFirebaseUid = Object.create(null);

    const addIndex = function(index, key, value) {
      if (!key) return;
      if (!index[key]) index[key] = [];
      index[key].push(value);
    };
    const maskEmail = function(value) {
      const email = String(value || "").trim().toLowerCase();
      const at = email.indexOf("@");
      if (at < 1) return email ? "[invalid-email]" : "";
      const local = email.slice(0, at);
      const domain = email.slice(at + 1);
      return local.charAt(0) + "***@" + domain;
    };
    const shortUid = function(value) {
      const uid = String(value || "").trim();
      return uid ? "…" + uid.slice(-6) : "";
    };
    const rowRef = function(rowNumber, id, email) {
      return {
        row: rowNumber,
        recordId: id || "",
        emailMasked: maskEmail(email)
      };
    };

    employeeRows.forEach(function(row, index) {
      const rowNumber = index + 2;
      const employeeId = normalizeEmployeeId_(row[employeeMap.Employee_ID]);
      const email = String(row[employeeMap.Email] || "").trim().toLowerCase();
      if (!employeeId) return;
      const ref = {
        row: rowNumber,
        employeeId: employeeId,
        email: email,
        status: normalizeStatus_(row[employeeMap.Status]),
        permanentlyDeleted: Boolean(row[employeeMap.Permanently_Deleted_At])
      };
      addIndex(employeeById, employeeId, ref);
      addIndex(employeeByEmail, email, ref);
    });

    userRows.forEach(function(row, index) {
      const rowNumber = index + 2;
      const userId = String(row[userMap.User_ID] || "").trim();
      const employeeId = normalizeEmployeeId_(row[userMap.Employee_ID]);
      const firebaseUid = String(row[userMap.Firebase_UID] || "").trim();
      const email = String(
        (userMap.Email !== undefined ? row[userMap.Email] : "") ||
        (userMap.Google_Email !== undefined ? row[userMap.Google_Email] : "") ||
        ""
      ).trim().toLowerCase();
      const emailField = userMap.Email !== undefined
        ? String(row[userMap.Email] || "").trim().toLowerCase() : "";
      const googleEmailField = userMap.Google_Email !== undefined
        ? String(row[userMap.Google_Email] || "").trim().toLowerCase() : "";
      const ref = {
        row: rowNumber,
        userId: userId,
        employeeId: employeeId,
        email: email,
        emailField: emailField,
        googleEmailField: googleEmailField,
        firebaseUid: firebaseUid,
        role: normalizeRole_(row[userMap.Role]),
        status: normalizeStatus_(row[userMap.Status]),
        accountGeneration: String(row[userMap.Account_Generation] || "").trim()
      };
      addIndex(userById, userId, ref);
      addIndex(userByEmployeeId, employeeId, ref);
      if (emailField) addIndex(userByEmail, emailField, ref);
      if (googleEmailField && googleEmailField !== emailField) {
        addIndex(userByEmail, googleEmailField, ref);
      }
      addIndex(userByFirebaseUid, firebaseUid, ref);
    });

    const duplicateFindings = function(index, makeItem) {
      Object.keys(index).forEach(function(key) {
        if (index[key].length > 1) {
          report.findings[makeItem.name].push(makeItem.build(key, index[key]));
        }
      });
    };

    duplicateFindings(employeeById, {
      name: "duplicateEmployeeIds",
      build: function(key, rows) {
        return { employeeId: key, rows: rows.map(r => rowRef(r.row, r.employeeId, r.email)) };
      }
    });
    duplicateFindings(employeeByEmail, {
      name: "duplicateEmployeeEmails",
      build: function(key, rows) {
        return { emailMasked: maskEmail(key), employees: rows.map(r => rowRef(r.row, r.employeeId, r.email)) };
      }
    });
    duplicateFindings(userById, {
      name: "duplicateUserIds",
      build: function(key, rows) {
        return { userId: key, rows: rows.map(r => ({ row: r.row, employeeId: r.employeeId })) };
      }
    });
    duplicateFindings(userByEmail, {
      name: "duplicateUserEmails",
      build: function(key, rows) {
        const uniqueRows = [];
        const seen = Object.create(null);
        rows.forEach(r => {
          if (!seen[r.row]) { seen[r.row] = true; uniqueRows.push(r); }
        });
        return {
          emailMasked: maskEmail(key),
          accounts: uniqueRows.map(r => ({ row: r.row, userId: r.userId, employeeId: r.employeeId }))
        };
      }
    });
    duplicateFindings(userByFirebaseUid, {
      name: "duplicateFirebaseUids",
      build: function(key, rows) {
        return {
          firebaseUidSuffix: shortUid(key),
          accounts: rows.map(r => ({ row: r.row, userId: r.userId, employeeId: r.employeeId }))
        };
      }
    });

    employeeRows.forEach(function(row, index) {
      const rowNumber = index + 2;
      const employeeId = normalizeEmployeeId_(row[employeeMap.Employee_ID]);
      if (!employeeId) return;
      const email = String(row[employeeMap.Email] || "").trim().toLowerCase();
      const employeeMatches = employeeById[employeeId] || [];
      if (employeeMatches.length !== 1) return;
      const linked = userByEmployeeId[employeeId] || [];
      if (linked.length !== 1) {
        report.findings.employeesWithoutExactlyOneAccount.push({
          employeeId: employeeId,
          employeeRow: rowNumber,
          accountCount: linked.length,
          emailMasked: maskEmail(email)
        });
        return;
      }
      const account = linked[0];
      if (email && account.email && email !== account.email) {
        report.findings.employeeAccountEmailMismatches.push({
          employeeId: employeeId,
          employeeRow: rowNumber,
          userId: account.userId,
          userRow: account.row,
          employeeEmailMasked: maskEmail(email),
          accountEmailMasked: maskEmail(account.email)
        });
      }
      if (row[employeeMap.Permanently_Deleted_At]) {
        report.findings.permanentlyDeletedEmployeesWithLinkedAccounts.push({
          employeeId: employeeId,
          employeeRow: rowNumber,
          userId: account.userId,
          userRow: account.row,
          firebaseUidSuffix: shortUid(account.firebaseUid)
        });
      }
    });

    userRows.forEach(function(row, index) {
      const rowNumber = index + 2;
      const userId = String(row[userMap.User_ID] || "").trim();
      const employeeId = normalizeEmployeeId_(row[userMap.Employee_ID]);
      const role = normalizeRole_(row[userMap.Role]);
      if (!userId) return;
      const employeeMatches = employeeById[employeeId] || [];
      // Employee-role accounts must link to exactly one employee. Non-employee
      // roles may legitimately be standalone; if they carry an Employee_ID,
      // that reference must still resolve exactly once.
      if ((role === "EMPLOYEE" || employeeId) && employeeMatches.length !== 1) {
        report.findings.accountsWithoutExactlyOneEmployee.push({
          userId: userId,
          userRow: rowNumber,
          role: role,
          employeeId: employeeId,
          employeeCount: employeeMatches.length
        });
      }
      const accountEmail = String(
        (userMap.Email !== undefined ? row[userMap.Email] : "") ||
        (userMap.Google_Email !== undefined ? row[userMap.Google_Email] : "") ||
        ""
      ).trim().toLowerCase();
      const emailValue = userMap.Email !== undefined
        ? String(row[userMap.Email] || "").trim().toLowerCase() : "";
      const googleValue = userMap.Google_Email !== undefined
        ? String(row[userMap.Google_Email] || "").trim().toLowerCase() : "";
      if (emailValue && googleValue && emailValue !== googleValue) {
        report.findings.userEmailFieldMismatches.push({
          userId: userId,
          userRow: rowNumber,
          emailMasked: maskEmail(emailValue),
          googleEmailMasked: maskEmail(googleValue)
        });
      }
      const firebaseUid = String(row[userMap.Firebase_UID] || "").trim();
      if (!firebaseUid) {
        report.findings.accountsMissingFirebaseUid.push({
          userId: userId, userRow: rowNumber, employeeId: employeeId
        });
      }
      if (!String(row[userMap.Account_Generation] || "").trim()) {
        report.findings.accountsMissingAccountGeneration.push({
          userId: userId, userRow: rowNumber, employeeId: employeeId
        });
      }
      const accountStatus = normalizeStatus_(row[userMap.Status]);
      const employee = employeeMatches.length === 1 ? employeeMatches[0] : null;
      const employeeStatus = employee ? employee.status : "";
      if (firebaseUid &&
          (accountStatus !== "ACTIVE" || (employeeStatus && employeeStatus !== "ACTIVE"))) {
        report.findings.archivedOrInactiveAccountsWithFirebaseIdentity.push({
          userId: userId,
          userRow: rowNumber,
          employeeId: employeeId,
          accountStatus: accountStatus,
          employeeStatus: employeeStatus,
          firebaseUidSuffix: shortUid(firebaseUid),
          note: "Identity retained; this is expected under the current lifecycle design, not proof of a defect."
        });
      }
    });

    report.counts.employeeRows = employeeRows.length;
    report.counts.userRows = userRows.length;
    report.counts.employeesWithIds = Object.keys(employeeById).length;
    report.counts.accountsWithIds = Object.keys(userById).length;
    report.counts.findings = {};
    Object.keys(report.findings).forEach(function(key) {
      report.counts.findings[key] = report.findings[key].length;
    });
    // Retained Firebase identities for inactive/archived accounts are
    // informational by design; all other findings require review.
    const reviewKeys = Object.keys(report.findings).filter(function(key) {
      return key !== "archivedOrInactiveAccountsWithFirebaseIdentity";
    });
    report.clean = reviewKeys.every(function(key) {
      return report.findings[key].length === 0;
    });
    report.ok = true;
  } catch (error) {
    report.errors.push(String(error && error.message ? error.message : error));
  }

  Logger.log("STIKI ACCOUNT IDENTITY INTEGRITY AUDIT (READ ONLY)");
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}
