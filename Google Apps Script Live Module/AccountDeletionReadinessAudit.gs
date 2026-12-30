
/**
 * STIKI Payroll - Account Deletion Readiness Audit (Phase 3C)
 *
 * STRICTLY READ-ONLY.
 * Does not contact Firebase or modify any spreadsheet or account.
 *
 * Runner:
 *   runAccountDeletionReadinessAuditForEmp003()
 */

function runAccountDeletionReadinessAuditForEmp003() {
  const developer = getUserById_("STIKI-0001");

  if (!developer) {
    throw new Error("Developer account STIKI-0001 was not found.");
  }

  const actor = {
    userId: developer.userId,
    role: developer.role
  };

  const report = auditAccountDeletionReadinessReadOnly_(
    actor,
    "adce8aff-3770-4081-940e-dd9851798c2c"
  );

  Logger.log(
    "STIKI ACCOUNT DELETION READINESS AUDIT (PHASE 3C — READ ONLY)"
  );
  Logger.log(JSON.stringify(report, null, 2));

  return report;
}


function auditAccountDeletionReadinessReadOnly_(actor, deletionJobId) {
  const authorizedActor = assertActor_(actor);

  if (
    normalizeRole_(authorizedActor.role) !==
    APP_CONFIG.ROLES.DEVELOPER
  ) {
    throw new Error(
      "Only an active Developer may run the Phase 3C readiness audit."
    );
  }

  const jobId = String(deletionJobId || "").trim();

  if (!jobId || jobId.length > 120) {
    throw new Error("A valid Deletion Job ID is required.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const archive = openVerifiedDeletedAccountsArchive_();

    const profileSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.PROFILE_SHEET
    );

    const ledgerSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.DELETION_LEDGER_SHEET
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
      "Deletion_Job_ID",
      "Employee_ID",
      "User_ID",
      "Account_Generation",
      "Firebase_UID",
      "Email",
      "Deletion_Status",
      "Firebase_Cleanup_Status",
      "Archive_Record_ID",
      "Requested_By",
      "Email_Reuse_Allowed"
    ]);

    const employeeId = normalizeEmployeeId_(lv[l.Employee_ID]);
    const userId = deletedArchiveText_(lv[l.User_ID]);
    const generation = deletedArchiveText_(lv[l.Account_Generation]);
    const firebaseUid = deletedArchiveText_(lv[l.Firebase_UID]);
    const archiveRecordId = deletedArchiveText_(
      lv[l.Archive_Record_ID]
    );
    const requestedBy = deletedArchiveText_(lv[l.Requested_By]);

    const deletionStatus = deletedArchiveText_(
      lv[l.Deletion_Status]
    ).toUpperCase();

    const cleanupStatus = deletedArchiveText_(
      lv[l.Firebase_Cleanup_Status]
    ).toUpperCase();

    const emailReuseAllowed =
      lv[l.Email_Reuse_Allowed] === true ||
      String(lv[l.Email_Reuse_Allowed])
        .trim()
        .toUpperCase() === "TRUE";

    const ledgerEmail = deletedArchiveText_(
      lv[l.Email]
    ).toLowerCase();

    if (
      !employeeId ||
      !userId ||
      !generation ||
      !firebaseUid ||
      !archiveRecordId
    ) {
      throw new Error(
        "Deletion job is missing required identity fields."
      );
    }

    const profile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      archiveRecordId
    );

    if (!profile) {
      throw new Error("Linked archive snapshot was not found.");
    }

    const p = profile.map;
    const pv = profile.values;

    requireColumns_(p, [
      "Archive_Record_ID",
      "Deletion_Job_ID",
      "Employee_ID",
      "User_ID",
      "Account_Generation",
      "Firebase_UID",
      "First_Name",
      "Middle_Name",
      "Last_Name",
      "Email",
      "Mobile",
      "Department_ID",
      "Position_ID",
      "Employment_Type",
      "Hire_Date",
      "Basic_Salary",
      "Employment_Status",
      "Account_Status",
      "Original_Created_At",
      "Verification_Status",
      "Data_SHA256"
    ]);

    const profileJobId = deletedArchiveText_(
      pv[p.Deletion_Job_ID]
    );

    const profileEmployeeId = normalizeEmployeeId_(
      pv[p.Employee_ID]
    );

    const profileUserId = deletedArchiveText_(
      pv[p.User_ID]
    );

    const profileGeneration = deletedArchiveText_(
      pv[p.Account_Generation]
    );

    const profileFirebaseUid = deletedArchiveText_(
      pv[p.Firebase_UID]
    );

    const profileEmail = deletedArchiveText_(
      pv[p.Email]
    ).toLowerCase();

    const profileVerified =
      deletedArchiveText_(pv[p.Verification_Status])
        .toUpperCase() === "VERIFIED";

    // Recreate the exact source object used by the archive writer.
    const snapshotSource = {
      Employee_ID: profileEmployeeId,
      User_ID: profileUserId,
      Account_Generation: profileGeneration,
      Firebase_UID: profileFirebaseUid,
      First_Name: deletedArchiveText_(pv[p.First_Name]),
      Middle_Name: deletedArchiveText_(pv[p.Middle_Name]),
      Last_Name: deletedArchiveText_(pv[p.Last_Name]),
      Email: deletedArchiveText_(pv[p.Email]),
      Mobile: deletedArchiveText_(pv[p.Mobile]),
      Department_ID: deletedArchiveText_(pv[p.Department_ID]),
      Position_ID: deletedArchiveText_(pv[p.Position_ID]),
      Employment_Type: deletedArchiveText_(pv[p.Employment_Type]),
      Hire_Date: deletedArchiveDateText_(pv[p.Hire_Date]),
      Basic_Salary: deletedArchiveText_(pv[p.Basic_Salary]),
      Employment_Status: deletedArchiveText_(
        pv[p.Employment_Status]
      ),
      Account_Status: deletedArchiveText_(pv[p.Account_Status]),
      Original_Created_At: deletedArchiveDateText_(
        pv[p.Original_Created_At]
      )
    };

    const storedDigest = deletedArchiveText_(
      pv[p.Data_SHA256]
    );

    const calculatedDigest = deletedArchiveSha256_(
      snapshotSource
    );

    const snapshotHashMatches =
      Boolean(storedDigest) &&
      storedDigest === calculatedDigest;

    // Verify current Employee record.
    const employee = deletedArchiveFindUniqueRecord_(
      getSheet_(APP_CONFIG.SHEETS.EMPLOYEES),
      "Employee_ID",
      employeeId
    );

    if (!employee) {
      throw new Error("Linked Employee record was not found.");
    }

    requireColumns_(employee.map, [
      "Employee_ID",
      "Status",
      "Permanently_Deleted_At",
      "Email"
    ]);

    const employeeStatus = normalizeStatus_(
      employee.values[employee.map.Status]
    );

    const employeeArchived =
      employeeStatus === "ARCHIVED";

    const employeeNotPermanentlyDeleted =
      !employee.values[employee.map.Permanently_Deleted_At];

    // Verify linked Users record.
    const user = deletedArchiveFindUniqueRecord_(
      getUsersSheet_(),
      "Employee_ID",
      employeeId
    );

    if (!user) {
      throw new Error("Linked STIKI User account was not found.");
    }

    const u = user.map;
    const uv = user.values;

    requireColumns_(u, [
      "User_ID",
      "Employee_ID",
      "Role",
      "Status",
      "Account_Generation",
      "Firebase_UID"
    ]);

    // Match archive writer's email source precedence.
    const employeeEmail = deletedArchiveText_(
      employee.values[employee.map.Email]
    );

    const userEmail = u.Email !== undefined
      ? deletedArchiveText_(uv[u.Email])
      : "";

    const googleEmail = u.Google_Email !== undefined
      ? deletedArchiveText_(uv[u.Google_Email])
      : "";

    const currentEmail = (
      employeeEmail || userEmail || googleEmail
    ).toLowerCase();

    const currentAccountMatches =
      deletedArchiveText_(uv[u.User_ID]) === userId &&
      normalizeEmployeeId_(uv[u.Employee_ID]) === employeeId &&
      normalizeRole_(uv[u.Role]) === APP_CONFIG.ROLES.EMPLOYEE &&
      normalizeStatus_(uv[u.Status]) ===
        APP_CONFIG.ACCOUNT_STATUS.INACTIVE &&
      deletedArchiveText_(uv[u.Account_Generation]) === generation &&
      deletedArchiveText_(uv[u.Firebase_UID]) === firebaseUid;

    // Individual comparisons. Values are never exposed.
    const archiveSnapshotLinkChecks = {
      deletionJobIdMatches:
        profileJobId === jobId,

      employeeIdMatches:
        profileEmployeeId === employeeId,

      userIdMatches:
        profileUserId === userId,

      accountGenerationMatches:
        profileGeneration === generation,

      firebaseUidMatches:
        Boolean(profileFirebaseUid) &&
        profileFirebaseUid === firebaseUid
    };

    const archiveSnapshotMatchesLedger =
      Object.keys(archiveSnapshotLinkChecks).every(
        key => archiveSnapshotLinkChecks[key] === true
      );

    const checks = {
      archiveConfigurationAndHeadersVerified: true,
      uniqueDeletionJobFound: true,

      ledgerJobIdMatches:
        deletedArchiveText_(lv[l.Deletion_Job_ID]) === jobId,

      ledgerRequesterMatchesDeveloper:
        requestedBy === authorizedActor.userId,

      ledgerPendingState:
        deletionStatus === "PENDING_FIREBASE_CLEANUP" &&
        cleanupStatus === "PENDING",

      emailReuseDisabled:
        !emailReuseAllowed,

      uniqueArchiveSnapshotFound: true,

      archiveSnapshotMarkedVerified:
        profileVerified,

      archiveSnapshotHashMatches:
        snapshotHashMatches,

      archiveSnapshotMatchesLedger:
        archiveSnapshotMatchesLedger,

      employeeStillArchived:
        employeeArchived,

      employeeNotPermanentlyDeleted:
        employeeNotPermanentlyDeleted,

      linkedUserStillInactiveEmployee:
        currentAccountMatches,

      ledgerEmailMatchesArchive:
        Boolean(ledgerEmail) &&
        ledgerEmail === profileEmail,

      currentEmailMatchesArchive:
        Boolean(currentEmail) &&
        currentEmail === profileEmail
    };

    const failedChecks = Object.keys(checks).filter(
      key => checks[key] !== true
    );

    const passed = failedChecks.length === 0;

    return {
      ok: true,
      phase: "3C",
      readOnly: true,
      auditPassed: passed,
      readinessForFurtherReview: passed,

      deletionJobId: jobId,
      employeeId: employeeId,
      userId: userId,
      archiveRecordId: archiveRecordId,

      checks: checks,

      archiveSnapshotLinkChecks:
        archiveSnapshotLinkChecks,

      failedChecks: failedChecks,

      firebaseLookup: {
        phase3BPreviouslyVerified: true,
        note:
          "Phase 3B result is separate; this Phase 3C audit does not contact Firebase."
      },

      changes: {
        sourceRecordsChanged: 0,
        ledgerRowsChanged: 0,
        archiveRowsChanged: 0,
        firebaseIdentitiesChanged: 0,
        sessionsChanged: 0,
        payrollOrAttendanceChanged: false
      },

      nextStep: passed
        ? "Read-only consistency audit passed. This is not approval or execution of Firebase deletion."
        : "Read-only consistency audit found failed checks. Do not proceed to cleanup."
    };

  } finally {
    lock.releaseLock();
  }
}
