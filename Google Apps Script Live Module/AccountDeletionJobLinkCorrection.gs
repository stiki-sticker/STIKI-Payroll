
/**
 * STIKI PAYROLL
 * ACCOUNT DELETION JOB LINK CORRECTION
 *
 * CONTROLLED METADATA CORRECTION.
 *
 * Changes only the archive profile's Deletion_Job_ID.
 * Preserves the profile data and SHA-256 digest.
 *
 * Writes an audit entry and verifies both records.
 *
 * Target: EMP-003
 */

function runAccountDeletionJobLinkCorrectionForEmp003() {
  const EXPECTED_JOB_ID =
    "adce8aff-3770-4081-940e-dd9851798c2c";

  const EXPECTED_ARCHIVE_RECORD_ID =
    "d44145a5-d5e6-4921-8eb9-bf6b315d0152";

  const EXPECTED_OLD_ARCHIVE_JOB_ID =
    "STIKI-ARCHIVE-TEST-a17c4fb8-c56d-431f-891f-1164ecc07dcb";

  const EXPECTED_EMPLOYEE_ID = "EMP-003";

  const developer = getUserById_("STIKI-0001");

  if (!developer) {
    throw new Error("Developer account not found.");
  }

  const actor = assertActor_({
    userId: developer.userId,
    role: developer.role
  });

  if (normalizeRole_(actor.role) !== APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Active Developer authorization required.");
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

    const accessSheet = archive.getSheetByName(
      DELETED_ACCOUNTS_ARCHIVE_CONFIG.ACCESS_LOG_SHEET
    );

    verifyDeletedArchiveHeaders_(
      profileSheet,
      DELETED_ACCOUNT_PROFILE_HEADERS
    );

    verifyDeletedArchiveHeaders_(
      ledgerSheet,
      ACCOUNT_DELETION_LEDGER_HEADERS
    );

    verifyDeletedArchiveHeaders_(
      accessSheet,
      DELETED_ACCOUNT_ACCESS_HEADERS
    );

    const ledger = deletedArchiveFindUniqueRecord_(
      ledgerSheet,
      "Deletion_Job_ID",
      EXPECTED_JOB_ID
    );

    if (!ledger) {
      throw new Error("Expected unique ledger job not found.");
    }

    const l = ledger.map;
    const lv = ledger.values;

    if (
      deletedArchiveText_(lv[l.Employee_ID]) !== EXPECTED_EMPLOYEE_ID ||
      deletedArchiveText_(lv[l.Archive_Record_ID]) !==
        EXPECTED_ARCHIVE_RECORD_ID
    ) {
      throw new Error("Ledger identity or archive reference mismatch.");
    }

    if (
      deletedArchiveText_(lv[l.Deletion_Status]) !==
        "PENDING_FIREBASE_CLEANUP" ||
      deletedArchiveText_(lv[l.Firebase_Cleanup_Status]) !== "PENDING" ||
      String(lv[l.Email_Reuse_Allowed]).trim().toUpperCase() === "TRUE"
    ) {
      throw new Error("Ledger is not in the expected safe pending state.");
    }

    if (deletedArchiveText_(lv[l.Requested_By]) !== actor.userId) {
      throw new Error("Ledger requester does not match Developer.");
    }

    const profile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      EXPECTED_ARCHIVE_RECORD_ID
    );

    if (!profile) {
      throw new Error("Expected unique archive profile not found.");
    }

    const p = profile.map;
    const pv = profile.values;

    const oldJobId = deletedArchiveText_(
      pv[p.Deletion_Job_ID]
    );

    if (oldJobId !== EXPECTED_OLD_ARCHIVE_JOB_ID) {
      throw new Error(
        "Archive job ID differs from the expected original value. No changes made."
      );
    }

    if (
      deletedArchiveText_(pv[p.Verification_Status]) !== "VERIFIED" ||
      deletedArchiveText_(pv[p.Employee_ID]) !== EXPECTED_EMPLOYEE_ID ||
      deletedArchiveText_(pv[p.User_ID]) !==
        deletedArchiveText_(lv[l.User_ID]) ||
      deletedArchiveText_(pv[p.Account_Generation]) !==
        deletedArchiveText_(lv[l.Account_Generation]) ||
      deletedArchiveText_(pv[p.Firebase_UID]) !==
        deletedArchiveText_(lv[l.Firebase_UID])
    ) {
      throw new Error(
        "Archive identity verification failed. No changes made."
      );
    }

    if (
      deletedArchiveText_(pv[p.Email]).toLowerCase() !==
      deletedArchiveText_(lv[l.Email]).toLowerCase()
    ) {
      throw new Error("Archive and ledger email mismatch.");
    }

    // Recalculate the original profile digest before changing metadata.
    const sourceBefore = {};

    [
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
      "Original_Created_At"
    ].forEach(key => {
      const value = pv[p[key]];
      sourceBefore[key] =
        key === "Hire_Date" || key === "Original_Created_At"
          ? deletedArchiveDateText_(value)
          : deletedArchiveText_(value);
    });

    const originalDigest = deletedArchiveSha256_(sourceBefore);

    if (
      originalDigest !== deletedArchiveText_(pv[p.Data_SHA256])
    ) {
      throw new Error("Original archive SHA-256 verification failed.");
    }

    // Final uniqueness check before writing.
    if (
      deletedArchiveFindUniqueRecord_(
        profileSheet,
        "Deletion_Job_ID",
        EXPECTED_JOB_ID
      )
    ) {
      throw new Error(
        "The target job ID already exists on another archive profile."
      );
    }

    // Update exactly one cell: the archive Deletion_Job_ID.
    const targetCell = profileSheet.getRange(
      profile.rowNumber,
      p.Deletion_Job_ID + 1
    );

    targetCell.setValue(EXPECTED_JOB_ID);
    SpreadsheetApp.flush();

    // Read back the changed profile.
    const updatedProfile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      EXPECTED_ARCHIVE_RECORD_ID
    );

    if (
      !updatedProfile ||
      deletedArchiveText_(
        updatedProfile.values[p.Deletion_Job_ID]
      ) !== EXPECTED_JOB_ID
    ) {
      throw new Error(
        "Archive job ID read-back failed. Stop and inspect the record."
      );
    }

    // Confirm original data digest is unchanged.
    const updatedSource = {};

    Object.keys(sourceBefore).forEach(key => {
      const value = updatedProfile.values[p[key]];
      updatedSource[key] =
        key === "Hire_Date" || key === "Original_Created_At"
          ? deletedArchiveDateText_(value)
          : deletedArchiveText_(value);
    });

    const updatedDigest = deletedArchiveSha256_(updatedSource);

    if (
      updatedDigest !== originalDigest ||
      deletedArchiveText_(
        updatedProfile.values[p.Data_SHA256]
      ) !== originalDigest
    ) {
      throw new Error(
        "Profile digest changed unexpectedly. Stop for manual review."
      );
    }

    // Record the controlled metadata correction.
    deletedArchiveAppendAccessLog_(accessSheet, {
      Actor_User_ID: actor.userId,
      Actor_Role: actor.role,
      Action: "CORRECT_ARCHIVE_DELETION_JOB_LINK",
      Archive_Record_ID: EXPECTED_ARCHIVE_RECORD_ID,
      Employee_ID: EXPECTED_EMPLOYEE_ID,
      Details:
        "Controlled metadata correction. Replaced the test-only archive " +
        "job reference with the existing pending ledger job ID. " +
        "Profile source fields and SHA-256 digest preserved. " +
        "No Firebase or source-account changes."
    });

    // Verify both records again.
    const finalLedger = deletedArchiveFindUniqueRecord_(
      ledgerSheet,
      "Deletion_Job_ID",
      EXPECTED_JOB_ID
    );

    const finalProfile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      EXPECTED_ARCHIVE_RECORD_ID
    );

    if (
      !finalLedger ||
      !finalProfile ||
      deletedArchiveText_(
        finalProfile.values[p.Deletion_Job_ID]
      ) !== EXPECTED_JOB_ID ||
      deletedArchiveText_(
        finalLedger.values[finalLedger.map.Archive_Record_ID]
      ) !== EXPECTED_ARCHIVE_RECORD_ID
    ) {
      throw new Error(
        "Final archive-ledger link verification failed."
      );
    }

    const report = {
      ok: true,
      phase: "JOB_LINK_CORRECTION",
      correctionApplied: true,
      employeeId: EXPECTED_EMPLOYEE_ID,
      archiveRecordId: EXPECTED_ARCHIVE_RECORD_ID,
      previousArchiveJobId: EXPECTED_OLD_ARCHIVE_JOB_ID,
      correctedArchiveJobId: EXPECTED_JOB_ID,
      ledgerJobIdPreserved: true,
      archiveLedgerLinkVerified: true,
      originalSha256: originalDigest,
      finalSha256: updatedDigest,
      sha256Preserved: originalDigest === updatedDigest,
      accessLogRecorded: true,
      changes: {
        archiveMetadataCellsChanged: 1,
        archiveProfileRowsChanged: 0,
        ledgerRowsChanged: 0,
        employeeRowsChanged: 0,
        userRowsChanged: 0,
        firebaseIdentitiesChanged: 0,
        sessionsChanged: 0,
        payrollOrAttendanceChanged: false
      },
      nextStep:
        "Run the Phase 3C read-only readiness audit again. " +
        "Do not proceed to Firebase cleanup until independently reviewed."
    };

    Logger.log(
      "STIKI ACCOUNT DELETION JOB LINK CORRECTION"
    );

    Logger.log(JSON.stringify(report, null, 2));

    return report;

  } finally {
    lock.releaseLock();
  }
}
