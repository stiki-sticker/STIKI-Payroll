/**
 * STIKI Payroll - Account Deletion Verification Authorization (Phase 3A)
 *
 * Read-only authorization gate for the Cloudflare Worker.
 *
 * This module does NOT call Firebase, delete identities, update the ledger,
 * modify Employees or Users, revoke sessions, or change payroll/attendance.
 *
 * It is intended to be called only from the authenticated API dispatcher after
 * doPost() has verified the private Cloudflare-to-GAS bridge secret.
 */

/**
 * API handler for the read-only Firebase identity verification authorization.
 *
 * Expected body fields:
 *   sessionToken  - existing STIKI session token
 *   deletionJobId - existing Account_Deletion_Ledger job ID
 *
 * The Firebase UID is never accepted from the caller. It is loaded from the
 * verified ledger row and checked against the verified archive snapshot and
 * current inactive STIKI account.
 */
function handleAccountDeletionVerificationApiAction_(action, body) {
  if (action !== "authorizeFirebaseIdentityVerification") {
    throw new Error("Account deletion verification action not available.");
  }

  const request = body && typeof body === "object" ? body : {};
  const authenticatedUser = requireAuthenticatedUser_(request.sessionToken);
  const developer = requireDeveloper_(authenticatedUser);

  return authorizeFirebaseIdentityVerification_(developer, request.deletionJobId);
}

/**
 * Returns the server-approved Firebase UID for one pending deletion job.
 *
 * Security checks:
 * - Requires a currently authenticated, active Developer.
 * - Requires one exact deletion job in the configured archive ledger.
 * - Requires PENDING_FIREBASE_CLEANUP / PENDING state and email reuse FALSE.
 * - Requires a VERIFIED archive snapshot matching all identity keys.
 * - Requires the current Employee record to remain ARCHIVED.
 * - Requires the current linked User record to remain INACTIVE and EMPLOYEE.
 * - Requires User_ID, Account_Generation, and Firebase_UID to match the ledger.
 *
 * This function is read-only. It returns only the minimum identifiers needed
 * by the Worker to perform a Firebase lookup. It does not return email,
 * password data, session data, or other employee profile fields.
 */
function authorizeFirebaseIdentityVerification_(authenticatedDeveloper, deletionJobId) {
  const actor = requireDeveloper_(authenticatedDeveloper);
  const jobId = String(deletionJobId || "").trim();

  if (!jobId || jobId.length > 120) {
    throw new Error("A valid Deletion Job ID is required.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const archive = openVerifiedDeletedAccountsArchive_();
    const ledgerSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.DELETION_LEDGER_SHEET
    );
    const profileSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET
    );

    const ledger = deletedArchiveFindUniqueRecord_(
      ledgerSheet,
      "Deletion_Job_ID",
      jobId
    );

    if (!ledger) {
      throw new Error("Deletion job was not found.");
    }

    const l = ledger.map;
    const lv = ledger.values;
    requireColumns_(l, [
      "Deletion_Job_ID", "Employee_ID", "User_ID", "Account_Generation",
      "Firebase_UID", "Deletion_Status", "Firebase_Cleanup_Status",
      "Archive_Record_ID", "Requested_By", "Email_Reuse_Allowed"
    ]);

    const employeeId = normalizeEmployeeId_(lv[l.Employee_ID]);
    const userId = deletedArchiveText_(lv[l.User_ID]);
    const generation = deletedArchiveText_(lv[l.Account_Generation]);
    const firebaseUid = deletedArchiveText_(lv[l.Firebase_UID]);
    const archiveRecordId = deletedArchiveText_(lv[l.Archive_Record_ID]);
    const requestedBy = deletedArchiveText_(lv[l.Requested_By]);
    const deletionStatus = deletedArchiveText_(lv[l.Deletion_Status]).toUpperCase();
    const cleanupStatus = deletedArchiveText_(lv[l.Firebase_Cleanup_Status]).toUpperCase();
    const emailReuseAllowed = lv[l.Email_Reuse_Allowed] === true ||
      String(lv[l.Email_Reuse_Allowed]).trim().toUpperCase() === "TRUE";

    if (!employeeId || !userId || !generation || !firebaseUid || !archiveRecordId) {
      throw new Error("Deletion job is missing required identity fields.");
    }
    if (requestedBy !== actor.userId) {
      throw new Error("Deletion job requester does not match the authorized Developer.");
    }
    if (deletionStatus !== "PENDING_FIREBASE_CLEANUP" || cleanupStatus !== "PENDING") {
      throw new Error("Deletion job is not in the expected pending Firebase verification state.");
    }
    if (emailReuseAllowed) {
      throw new Error("Email reuse is already enabled; this job cannot enter Firebase verification.");
    }

    const profile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      archiveRecordId
    );
    if (!profile) {
      throw new Error("The linked archive snapshot was not found.");
    }

    const p = profile.map;
    const pv = profile.values;
    requireColumns_(p, [
      "Archive_Record_ID", "Employee_ID", "User_ID", "Account_Generation",
      "Firebase_UID", "Verification_Status"
    ]);

    const profileMatches =
      deletedArchiveText_(pv[p.Verification_Status]).toUpperCase() === "VERIFIED" &&
      normalizeEmployeeId_(pv[p.Employee_ID]) === employeeId &&
      deletedArchiveText_(pv[p.User_ID]) === userId &&
      deletedArchiveText_(pv[p.Account_Generation]) === generation &&
      deletedArchiveText_(pv[p.Firebase_UID]) === firebaseUid;

    if (!profileMatches) {
      throw new Error("Deletion job identity does not match its VERIFIED archive snapshot.");
    }

    const employee = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.EMPLOYEES),
      "Employee_ID",
      employeeId
    );
    if (!employee) {
      throw new Error("The linked Employee record was not found.");
    }

    requireColumns_(employee.map, ["Status", "Permanently_Deleted_At"]);
    if (
      normalizeStatus_(employee.values[employee.map.Status]) !== "ARCHIVED" ||
      employee.values[employee.map.Permanently_Deleted_At]
    ) {
      throw new Error("The linked Employee record is no longer in the expected ARCHIVED state.");
    }

    const user = deletedArchiveFindUniqueRecord_(
      getUsersSheet_(),
      "Employee_ID",
      employeeId
    );
    if (!user) {
      throw new Error("The linked STIKI User account was not found.");
    }

    const u = user.map;
    const uv = user.values;
    requireColumns_(u, [
      "User_ID", "Employee_ID", "Role", "Status",
      "Account_Generation", "Firebase_UID"
    ]);

    const currentAccountMatches =
      deletedArchiveText_(uv[u.User_ID]) === userId &&
      normalizeEmployeeId_(uv[u.Employee_ID]) === employeeId &&
      normalizeRole_(uv[u.Role]) === APP_CONFIG.ROLES.EMPLOYEE &&
      normalizeStatus_(uv[u.Status]) === APP_CONFIG.ACCOUNT_STATUS.INACTIVE &&
      deletedArchiveText_(uv[u.Account_Generation]) === generation &&
      deletedArchiveText_(uv[u.Firebase_UID]) === firebaseUid;

    if (!currentAccountMatches) {
      throw new Error("The current STIKI account no longer matches the pending deletion job.");
    }

    const result = {
      ok: true,
      authorized: true,
      readOnly: true,
      purpose: "FIREBASE_IDENTITY_EXISTENCE_VERIFICATION",
      deletionJobId: jobId,
      employeeId: employeeId,
      userId: userId,
      accountGeneration: generation,
      firebaseUid: firebaseUid,
      archiveRecordId: archiveRecordId,
      deletionStatus: deletionStatus,
      firebaseCleanupStatus: cleanupStatus,
      authorizedBy: actor.userId,
      sourceRecordsChanged: 0,
      ledgerRowsChanged: 0,
      firebaseIdentitiesChanged: 0,
      sessionsChanged: 0,
      payrollOrAttendanceChanged: false
    };

    Logger.log("STIKI FIREBASE VERIFICATION AUTHORIZATION (READ ONLY)");
    Logger.log(JSON.stringify({
      ok: result.ok,
      authorized: result.authorized,
      readOnly: result.readOnly,
      purpose: result.purpose,
      deletionJobId: result.deletionJobId,
      employeeId: result.employeeId,
      userId: result.userId,
      archiveRecordId: result.archiveRecordId,
      deletionStatus: result.deletionStatus,
      firebaseCleanupStatus: result.firebaseCleanupStatus,
      authorizedBy: result.authorizedBy,
      sourceRecordsChanged: 0,
      ledgerRowsChanged: 0,
      firebaseIdentitiesChanged: 0,
      sessionsChanged: 0,
      payrollOrAttendanceChanged: false
    }, null, 2));

    return result;
  } finally {
    lock.releaseLock();
  }
}
