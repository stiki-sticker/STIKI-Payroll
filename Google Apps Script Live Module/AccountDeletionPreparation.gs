/**
 * STIKI Payroll - Account Deletion Preparation (Phases 1 and 2)
 *
 * Phase 1 is read-only and verifies deletion prerequisites.
 * Phase 2 writes one pending job to the existing deletion ledger after
 * repeating those checks under a script lock.
 *
 * This module does NOT delete Firebase identities, modify employee or user
 * source records, change sessions, alter payroll or attendance, or expose
 * a public API action.
 */

/**
 * Manual Apps Script editor diagnostic.
 *
 * Run with:
 *   runAccountDeletionPreflight()
 *
 * This function is intentionally read-only.
 */
function runAccountDeletionPreflight() {
  const developer = getUserById_("STIKI-0001");
  if (!developer) throw new Error("Developer account STIKI-0001 was not found.");

  const actor = { userId: developer.userId, role: developer.role };
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "Status", "Permanently_Deleted_At"]);

  const values = sheet.getDataRange().getValues();
  const archivedIds = [];
  for (let i = 1; i < values.length; i++) {
    if (
      normalizeStatus_(values[i][map.Status]) === "ARCHIVED" &&
      !values[i][map.Permanently_Deleted_At]
    ) {
      archivedIds.push(normalizeEmployeeId_(values[i][map.Employee_ID]));
    }
  }

  const results = [];
  archivedIds.forEach(id => {
    try {
      results.push(inspectAccountDeletionPreflight_(actor, id));
    } catch (error) {
      results.push({
        ok: false,
        employeeId: id,
        eligibleForPreparation: false,
        error: String(error && error.message ? error.message : error)
      });
    }
  });

  const report = {
    ok: true,
    readOnly: true,
    archivedEmployeesChecked: results.length,
    eligibleCount: results.filter(item => item.ok && item.eligibleForPreparation).length,
    blockedCount: results.filter(item => !item.ok).length,
    results: results,
    sourceRecordsChanged: 0,
    ledgerRowsChanged: 0,
    firebaseIdentitiesChanged: 0,
    sessionsChanged: 0
  };

  Logger.log("STIKI ACCOUNT DELETION PREFLIGHT (READ ONLY)");
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}
/**
 * Checks all prerequisites for a future deletion-preparation operation.
 * No spreadsheet cells are written and no Firebase or session APIs are called.
 */
function inspectAccountDeletionPreflight_(actor, employeeId) {
  const authorizedActor = assertActor_(actor);
  if (normalizeRole_(authorizedActor.role) !== APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Only an active Developer may inspect permanent-deletion readiness.");
  }

  const id = normalizeEmployeeId_(employeeId);
  if (!id) throw new Error("Employee ID is required.");

  const employee = deletedArchiveFindUniqueRecord_(
    getSheet_(APP_CONFIG.SHEETS.EMPLOYEES), "Employee_ID", id
  );
  if (!employee) throw new Error("Employee record was not found.");

  const employeeMap = employee.map;
  const employeeValues = employee.values;
  requireColumns_(employeeMap, [
    "Employee_ID", "Status", "Permanently_Deleted_At",
    "First_Name", "Last_Name", "Email"
  ]);

  if (employeeValues[employeeMap.Permanently_Deleted_At]) {
    throw new Error("This employee is already marked permanently deleted.");
  }
  const employeeStatus = normalizeStatus_(employeeValues[employeeMap.Status]);
  if (employeeStatus !== "ARCHIVED") {
    throw new Error("Employee must be ARCHIVED before permanent-deletion preparation.");
  }

  const user = deletedArchiveFindUniqueRecord_(
    getUsersSheet_(), "Employee_ID", id
  );
  if (!user) throw new Error("The linked STIKI user account was not found.");

  const userMap = user.map;
  const userValues = user.values;
  requireColumns_(userMap, [
    "User_ID", "Employee_ID", "Role", "Status",
    "Account_Generation", "Firebase_UID"
  ]);

  const userId = deletedArchiveText_(userValues[userMap.User_ID]);
  const accountRole = normalizeRole_(userValues[userMap.Role]);
  const accountStatus = normalizeStatus_(userValues[userMap.Status]);
  const accountGeneration = deletedArchiveText_(userValues[userMap.Account_Generation]);
  const firebaseUid = deletedArchiveText_(userValues[userMap.Firebase_UID]);

  if (!userId) throw new Error("Linked User_ID is blank.");
  if (accountRole !== APP_CONFIG.ROLES.EMPLOYEE) {
    throw new Error("The linked account is not an EMPLOYEE account.");
  }
  if (accountStatus !== APP_CONFIG.ACCOUNT_STATUS.INACTIVE) {
    throw new Error("The linked account must be INACTIVE before deletion preparation.");
  }
  if (!accountGeneration) throw new Error("Account_Generation is blank.");
  if (!firebaseUid) throw new Error("Firebase_UID is blank; identity cannot be safely matched.");

  const archive = openVerifiedDeletedAccountsArchive_();
  const profileSheet = archive.getSheetByName(DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET);
  const ledgerSheet = archive.getSheetByName(DELETED_ACCOUNTS_ARCHIVE_CONFIG.DELETION_LEDGER_SHEET);

  const profile = deletedArchiveFindUniqueRecord_(profileSheet, "Employee_ID", id);
  if (!profile) {
    throw new Error("A verified deleted-account profile snapshot is required before deletion.");
  }

  const profileMap = profile.map;
  const profileValues = profile.values;
  const profileStatus = deletedArchiveText_(profileValues[profileMap.Verification_Status]);
  if (profileStatus !== "VERIFIED") {
    throw new Error("The existing archive snapshot is not VERIFIED.");
  }

  const matchesSnapshot =
    deletedArchiveText_(profileValues[profileMap.User_ID]) === userId &&
    deletedArchiveText_(profileValues[profileMap.Account_Generation]) === accountGeneration &&
    deletedArchiveText_(profileValues[profileMap.Firebase_UID]) === firebaseUid;

  if (!matchesSnapshot) {
    throw new Error("The archive snapshot does not match the current linked account identity.");
  }

  const existingLedger = deletedArchiveFindUniqueRecord_(ledgerSheet, "Employee_ID", id);
  if (existingLedger) {
    throw new Error("A deletion-ledger record already exists for this employee; it requires a state-aware review.");
  }

  const emailValue =
    userMap.Email !== undefined ? userValues[userMap.Email] :
    userMap.Google_Email !== undefined ? userValues[userMap.Google_Email] :
    employeeValues[employeeMap.Email];
  const email = deletedArchiveText_(emailValue).toLowerCase();

  const result = {
    ok: true,
    readOnly: true,
    eligibleForPreparation: true,
    employeeId: id,
    employeeStatus: employeeStatus,
    linkedAccountStatus: accountStatus,
    linkedAccountRole: accountRole,
    userIdPresent: Boolean(userId),
    accountGenerationPresent: Boolean(accountGeneration),
    firebaseUidPresent: Boolean(firebaseUid),
    verifiedArchiveSnapshot: true,
    archiveRecordId: deletedArchiveText_(profileValues[profileMap.Archive_Record_ID]),
    deletionLedgerRecordExists: false,
    emailPresent: Boolean(email),
    sourceRecordsChanged: 0,
    ledgerRowsChanged: 0,
    firebaseIdentitiesChanged: 0,
    sessionsChanged: 0
  };

  return result;
}

/**
 * PHASE 2 — Creates a pending deletion job in the existing archive ledger.
 *
 * Manual Apps Script editor operation only. This function is NOT routed
 * through the public API and does NOT delete Firebase or STIKI records.
 *
 * Usage:
 *   prepareAccountDeletion("EMP-003")
 *
 * The Developer identity is resolved server-side as STIKI-0001.
 */
function prepareAccountDeletion(employeeId) {
  const id = normalizeEmployeeId_(employeeId);
  if (!id) throw new Error("Employee ID is required.");

  const developer = getUserById_("STIKI-0001");
  if (!developer) throw new Error("Developer account STIKI-0001 was not found.");
  const actor = { userId: developer.userId, role: developer.role };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // Recheck all Phase 1 prerequisites while holding the same script lock
    // used to protect the one-time ledger insert.
    const preflight = inspectAccountDeletionPreflight_(actor, id);
    if (!preflight.ok || preflight.eligibleForPreparation !== true) {
      throw new Error("Employee did not pass deletion preflight. No ledger row was written.");
    }

    const archive = openVerifiedDeletedAccountsArchive_();
    const ledgerSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.DELETION_LEDGER_SHEET
    );

    // Re-read the source identity under lock; do not trust data from a prior run.
    const employee = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.EMPLOYEES), "Employee_ID", id
    );
    const user = deletedArchiveFindUniqueRecord_(
      getUsersSheet_(), "Employee_ID", id
    );
    const profile = deletedArchiveFindUniqueRecord_(
      archive.getSheetByName(DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET),
      "Employee_ID",
      id
    );

    if (!employee || !user || !profile) {
      throw new Error("A required employee, account, or archive record is missing. No ledger row was written.");
    }
    if (deletedArchiveText_(profile.values[profile.map.Verification_Status]) !== "VERIFIED") {
      throw new Error("Archive snapshot is not VERIFIED. No ledger row was written.");
    }

    const userMap = user.map;
    const userValues = user.values;
    const userId = deletedArchiveText_(userValues[userMap.User_ID]);
    const accountGeneration = deletedArchiveText_(userValues[userMap.Account_Generation]);
    const firebaseUid = deletedArchiveText_(userValues[userMap.Firebase_UID]);
    const archiveRecordId = deletedArchiveText_(
      profile.values[profile.map.Archive_Record_ID]
    );

    if (!userId || !accountGeneration || !firebaseUid || !archiveRecordId) {
      throw new Error("A required account identity or archive reference is blank. No ledger row was written.");
    }

    // Enforce uniqueness on both Employee_ID and generated Deletion_Job_ID.
    if (deletedArchiveFindUniqueRecord_(ledgerSheet, "Employee_ID", id)) {
      throw new Error("A deletion-ledger record already exists for this employee. No new row was written.");
    }

    const emailValue =
      userMap.Email !== undefined ? userValues[userMap.Email] :
      userMap.Google_Email !== undefined ? userValues[userMap.Google_Email] :
      employee.values[employee.map.Email];
    const email = deletedArchiveText_(emailValue).toLowerCase();
    if (!email) {
      throw new Error("The linked account email is blank. No ledger row was written.");
    }

    const jobId = Utilities.getUuid();
    if (deletedArchiveFindUniqueRecord_(ledgerSheet, "Deletion_Job_ID", jobId)) {
      throw new Error("Generated Deletion Job ID collision. No ledger row was written.");
    }

    const now = new Date();
    const rowObject = {
      Deletion_Job_ID: jobId,
      Employee_ID: id,
      User_ID: userId,
      Account_Generation: accountGeneration,
      Firebase_UID: firebaseUid,
      Email: email,
      Deletion_Status: "PENDING_FIREBASE_CLEANUP",
      Firebase_Cleanup_Status: "PENDING",
      Archive_Record_ID: archiveRecordId,
      Requested_By: actor.userId,
      Requested_At: now,
      Firebase_Verified_At: "",
      Completed_At: "",
      Email_Reuse_Allowed: false,
      Last_Error: "",
      Updated_At: now,
      Notes: "Phase 2 preparation only. No Firebase identity or STIKI source record has been deleted."
    };

    const headers = ACCOUNT_DELETION_LEDGER_HEADERS;
    verifyDeletedArchiveHeaders_(ledgerSheet, headers);
    ledgerSheet.appendRow(headers.map(header =>
      rowObject[header] === undefined ? "" : rowObject[header]
    ));
    SpreadsheetApp.flush();

    // Read-back verification: if this fails, leave the row for manual review;
    // never attempt an automatic destructive rollback of an uncertain write.
    const saved = deletedArchiveFindUniqueRecord_(
      ledgerSheet, "Deletion_Job_ID", jobId
    );
    if (!saved) {
      throw new Error("Ledger write read-back failed. Do not retry until the ledger is inspected.");
    }

    const savedValues = saved.values;
    const savedMap = saved.map;
    const verified =
      deletedArchiveText_(savedValues[savedMap.Employee_ID]) === id &&
      deletedArchiveText_(savedValues[savedMap.User_ID]) === userId &&
      deletedArchiveText_(savedValues[savedMap.Account_Generation]) === accountGeneration &&
      deletedArchiveText_(savedValues[savedMap.Firebase_UID]) === firebaseUid &&
      deletedArchiveText_(savedValues[savedMap.Archive_Record_ID]) === archiveRecordId &&
      deletedArchiveText_(savedValues[savedMap.Deletion_Status]) === "PENDING_FIREBASE_CLEANUP" &&
      deletedArchiveText_(savedValues[savedMap.Firebase_Cleanup_Status]) === "PENDING" &&
      deletedArchiveText_(savedValues[savedMap.Email]).toLowerCase() === email &&
      savedValues[savedMap.Email_Reuse_Allowed] === false;

    if (!verified) {
      throw new Error("Ledger row was written but read-back verification failed. Keep the row and investigate; do not retry.");
    }

    const result = {
      ok: true,
      phase: 2,
      prepared: true,
      readBackVerified: true,
      employeeId: id,
      deletionJobId: jobId,
      deletionStatus: "PENDING_FIREBASE_CLEANUP",
      firebaseCleanupStatus: "PENDING",
      archiveRecordId: archiveRecordId,
      emailReuseAllowed: false,
      ledgerRowsAdded: 1,
      sourceRecordsChanged: 0,
      firebaseIdentitiesChanged: 0,
      sessionsChanged: 0,
      payrollOrAttendanceChanged: false,
      nextStep: "Independent Firebase identity verification and cleanup implementation; no deletion has occurred."
    };

    Logger.log("STIKI ACCOUNT DELETION PREPARATION (PHASE 2)");
    Logger.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * One-time Apps Script editor runner for the controlled EMP-003 test.
 * Select this zero-argument function in the editor and click Run.
 * It creates a pending ledger job only; it does not delete anything.
 */
function runAccountDeletionPreparationForEmp003() {
  return prepareAccountDeletion("EMP-003");
}
