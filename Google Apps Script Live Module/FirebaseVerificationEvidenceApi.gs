
/**
 * STIKI Payroll - Firebase Verification Evidence Recorder (Phase 4C)
 *
 * Records the verified Firebase lookup outcome in the existing
 * Archive_Access_Log. The Cloudflare Worker performs the actual lookup.
 *
 * Append-only evidence:
 * - Authenticates the active Developer session.
 * - Rechecks Phase 3A authorization.
 * - Validates the lookup result.
 * - Rechecks the ledger, archive, Employee and linked User.
 *
 * Does not modify Employees, Users, ledger, Firebase, sessions,
 * payroll, attendance, or email-reuse eligibility.
 *
 * Never stores Firebase UID, email, session token, or provider response.
 */

function handleFirebaseVerificationEvidenceApiAction_(action, body) {
  if (action !== "recordFirebaseIdentityVerificationEvidence") {
    throw new Error("Firebase verification evidence action not available.");
  }

  const request = body && typeof body === "object" ? body : {};
  const developer = requireDeveloper_(
    requireAuthenticatedUser_(request.sessionToken)
  );

  const jobId = String(request.deletionJobId || "").trim();
  if (!jobId || jobId.length > 120) {
    throw new Error("A valid Deletion Job ID is required.");
  }

  if (request.firebaseLookupVerified !== true) {
    throw new Error("Only a verified Firebase lookup result can be recorded.");
  }

  if (typeof request.firebaseIdentityExists !== "boolean") {
    throw new Error("Firebase identity existence result is invalid.");
  }

  const identityExists = request.firebaseIdentityExists;
  const emailVerified = request.firebaseEmailVerified;
  const accountDisabled = request.firebaseAccountDisabled;

  if (identityExists) {
    if (typeof emailVerified !== "boolean" ||
        typeof accountDisabled !== "boolean") {
      throw new Error("Firebase lookup metadata is incomplete.");
    }
  } else if (emailVerified !== null || accountDisabled !== null) {
    throw new Error("Absent Firebase identity must not include account metadata.");
  }

  const authorization = authorizeFirebaseIdentityVerification_(
    developer,
    jobId
  );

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

    const accessSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.ACCESS_LOG_SHEET
    );

    const ledger = deletedArchiveFindUniqueRecord_(
      ledgerSheet,
      "Deletion_Job_ID",
      jobId
    );

    if (!ledger) {
      throw new Error("Deletion job was not found during evidence recording.");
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

    const deletionStatus =
      deletedArchiveText_(lv[l.Deletion_Status]).toUpperCase();

    const cleanupStatus =
      deletedArchiveText_(lv[l.Firebase_Cleanup_Status]).toUpperCase();

    const emailReuseAllowed =
      lv[l.Email_Reuse_Allowed] === true ||
      String(lv[l.Email_Reuse_Allowed]).trim().toUpperCase() === "TRUE";

    if (
      employeeId !== authorization.employeeId ||
      userId !== authorization.userId ||
      generation !== authorization.accountGeneration ||
      firebaseUid !== authorization.firebaseUid ||
      archiveRecordId !== authorization.archiveRecordId ||
      requestedBy !== developer.userId ||
      deletionStatus !== "PENDING_FIREBASE_CLEANUP" ||
      cleanupStatus !== "PENDING" ||
      emailReuseAllowed
    ) {
      throw new Error(
        "Deletion job changed or no longer matches the authorized verification."
      );
    }

    const profile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      archiveRecordId
    );

    if (!profile) {
      throw new Error("Verified archive snapshot was not found.");
    }

    const p = profile.map;
    const pv = profile.values;

    requireColumns_(p, [
      "Archive_Record_ID", "Deletion_Job_ID", "Employee_ID", "User_ID",
      "Account_Generation", "Firebase_UID", "Verification_Status"
    ]);

    const profileMatches =
      deletedArchiveText_(pv[p.Verification_Status]).toUpperCase() === "VERIFIED" &&
      deletedArchiveText_(pv[p.Deletion_Job_ID]) === jobId &&
      normalizeEmployeeId_(pv[p.Employee_ID]) === employeeId &&
      deletedArchiveText_(pv[p.User_ID]) === userId &&
      deletedArchiveText_(pv[p.Account_Generation]) === generation &&
      deletedArchiveText_(pv[p.Firebase_UID]) === firebaseUid;

    if (!profileMatches) {
      throw new Error(
        "Verified archive snapshot no longer matches the deletion job."
      );
    }

    const employee = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.EMPLOYEES),
      "Employee_ID",
      employeeId
    );

    if (!employee) {
      throw new Error("Linked Employee record was not found.");
    }

    requireColumns_(employee.map, [
      "Status",
      "Permanently_Deleted_At"
    ]);

    if (
      normalizeStatus_(employee.values[employee.map.Status]) !== "ARCHIVED" ||
      employee.values[employee.map.Permanently_Deleted_At]
    ) {
      throw new Error(
        "Employee is no longer in the expected ARCHIVED state."
      );
    }

    // Corrected: use the existing Users sheet accessor.
    const user = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.USERS),
      "Employee_ID",
      employeeId
    );

    if (!user) {
      throw new Error("Linked STIKI User account was not found.");
    }

    const u = user.map;
    const uv = user.values;

    requireColumns_(u, [
      "User_ID", "Employee_ID", "Role", "Status",
      "Account_Generation", "Firebase_UID"
    ]);

    const currentUserMatches =
      deletedArchiveText_(uv[u.User_ID]) === userId &&
      normalizeEmployeeId_(uv[u.Employee_ID]) === employeeId &&
      normalizeRole_(uv[u.Role]) === APP_CONFIG.ROLES.EMPLOYEE &&
      normalizeStatus_(uv[u.Status]) === APP_CONFIG.ACCOUNT_STATUS.INACTIVE &&
      deletedArchiveText_(uv[u.Account_Generation]) === generation &&
      deletedArchiveText_(uv[u.Firebase_UID]) === firebaseUid;

    if (!currentUserMatches) {
      throw new Error(
        "Linked STIKI User no longer matches the pending deletion job."
      );
    }

    const auditRecordId = Utilities.getUuid();
    const timestamp = new Date();

    const details = JSON.stringify({
      phase: "4C",
      evidenceType: "FIREBASE_IDENTITY_EXISTENCE_LOOKUP",
      lookupVerified: true,
      firebaseIdentityExists: identityExists,
      firebaseEmailVerified: identityExists ? emailVerified : null,
      firebaseAccountDisabled: identityExists ? accountDisabled : null,
      readOnlyFirebaseOperation: true,
      sourceRecordsChanged: 0,
      ledgerRowsChanged: 0,
      firebaseIdentitiesChanged: 0,
      sessionsChanged: 0,
      payrollOrAttendanceChanged: false,
      emailReuseAllowed: false
    });

    const rowObject = {
      Access_ID: auditRecordId,
      Timestamp: timestamp,
      Actor_User_ID: developer.userId,
      Actor_Role: developer.role,
      Action: "FIREBASE_IDENTITY_LOOKUP_VERIFIED",
      Archive_Record_ID: archiveRecordId,
      Employee_ID: employeeId,
      Details: details
    };

    verifyDeletedArchiveHeaders_(
      accessSheet,
      DELETED_ACCOUNT_ACCESS_HEADERS
    );

    accessSheet.appendRow(
      DELETED_ACCOUNT_ACCESS_HEADERS.map(header =>
        rowObject[header] === undefined ? "" : rowObject[header]
      )
    );

    SpreadsheetApp.flush();

    const readBack = deletedArchiveFindUniqueRecord_(
      accessSheet,
      "Access_ID",
      auditRecordId
    );

    if (!readBack) {
      throw new Error(
        "Firebase verification evidence could not be read back."
      );
    }

    const rb = readBack.map;
    const rv = readBack.values;

    const readBackVerified =
      deletedArchiveText_(rv[rb.Actor_User_ID]) === developer.userId &&
      deletedArchiveText_(rv[rb.Action]) === "FIREBASE_IDENTITY_LOOKUP_VERIFIED" &&
      deletedArchiveText_(rv[rb.Archive_Record_ID]) === archiveRecordId &&
      normalizeEmployeeId_(rv[rb.Employee_ID]) === employeeId &&
      deletedArchiveText_(rv[rb.Details]) === details;

    if (!readBackVerified) {
      throw new Error(
        "Firebase verification evidence read-back did not match."
      );
    }

    const report = {
      ok: true,
      phase: "4C",
      evidenceRecorded: true,
      readBackVerified: true,
      readOnlyFirebaseLookup: true,
      deletionJobId: jobId,
      employeeId: employeeId,
      userId: userId,
      archiveRecordId: archiveRecordId,
      auditRecordId: auditRecordId,
      firebaseLookupVerified: true,
      firebaseIdentityExists: identityExists,
      firebaseEmailVerified: identityExists ? emailVerified : null,
      firebaseAccountDisabled: identityExists ? accountDisabled : null,
      accessLogRowsAdded: 1,
      employeeRecordsChanged: 0,
      userRecordsChanged: 0,
      ledgerRowsChanged: 0,
      archiveProfileRowsChanged: 0,
      firebaseIdentitiesChanged: 0,
      sessionsChanged: 0,
      payrollOrAttendanceChanged: false,
      emailReuseAllowed: false,
      permanentDeletionAuthorized: false,
      permanentDeletionPerformed: false
    };

    Logger.log(
      "STIKI FIREBASE VERIFICATION EVIDENCE (PHASE 4C)"
    );

    Logger.log(JSON.stringify(report, null, 2));
    return report;

  } finally {
    lock.releaseLock();
  }
}
