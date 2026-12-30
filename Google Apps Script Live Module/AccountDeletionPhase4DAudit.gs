
/**
 * STIKI Payroll — Phase 4D Evidence Audit
 *
 * STRICTLY READ-ONLY.
 *
 * Verifies the Phase 4C Firebase lookup evidence already recorded
 * in Archive_Access_Log.
 *
 * Also reruns the established Phase 3C consistency audit.
 *
 * Does NOT:
 * - append or edit archive rows;
 * - modify Employee, User, or ledger records;
 * - contact Firebase;
 * - change sessions;
 * - enable email reuse;
 * - authorize or perform permanent deletion.
 *
 * Runner:
 *   runAccountDeletionPhase4DAuditForEmp003()
 */

const ACCOUNT_DELETION_PHASE4D_CONFIG = Object.freeze({
  DEVELOPER_USER_ID: "STIKI-0001",
  DELETION_JOB_ID: "adce8aff-3770-4081-940e-dd9851798c2c",
  EXPECTED_ACTION: "FIREBASE_IDENTITY_LOOKUP_VERIFIED",
  EXPECTED_PHASE: "4C",
  EXPECTED_EVIDENCE_TYPE: "FIREBASE_IDENTITY_EXISTENCE_LOOKUP"
});


function runAccountDeletionPhase4DAuditForEmp003() {
  const cfg = ACCOUNT_DELETION_PHASE4D_CONFIG;

  // Resolve the Developer account server-side.
  const developer = getUserById_(cfg.DEVELOPER_USER_ID);

  if (!developer) {
    throw new Error("Developer account was not found.");
  }

  const actor = {
    userId: developer.userId,
    role: developer.role
  };

  // Re-run the established consistency audit.
  // This helper is read-only and manages its own script lock.
  const readiness = auditAccountDeletionReadinessReadOnly_(
    actor,
    cfg.DELETION_JOB_ID
  );

  if (
    readiness.ok !== true ||
    readiness.auditPassed !== true
  ) {
    const failed = readiness.failedChecks || [];

    const blockedReport = {
      ok: false,
      phase: "4D",
      readOnly: true,
      auditPassed: false,
      reason: "Phase 3C consistency audit did not pass.",
      failedChecks: failed,
      phase3CReadinessPassed: false,
      evidenceAuditPerformed: false,
      changes: phase4DNoChanges_(),
      authorization: phase4DNoAuthorization_()
    };

    Logger.log(
      "STIKI PHASE 4D AUDIT — BLOCKED"
    );
    Logger.log(JSON.stringify(blockedReport, null, 2));

    return blockedReport;
  }

  // Open and validate the existing archive.
  const archive = openVerifiedDeletedAccountsArchive_();

  const ledgerSheet = archive.getSheetByName(
    DELETED_ACCOUNTS_ARCHIVE_CONFIG.DELETION_LEDGER_SHEET
  );

  const accessSheet = archive.getSheetByName(
    DELETED_ACCOUNTS_ARCHIVE_CONFIG.ACCESS_LOG_SHEET
  );

  // Locate the unique pending deletion job.
  const ledger = deletedArchiveFindUniqueRecord_(
    ledgerSheet,
    "Deletion_Job_ID",
    cfg.DELETION_JOB_ID
  );

  if (!ledger) {
    throw new Error("Phase 4D could not find the deletion ledger job.");
  }

  const l = ledger.map;
  const lv = ledger.values;

  requireColumns_(l, [
    "Deletion_Job_ID",
    "Employee_ID",
    "Firebase_UID",
    "Email",
    "Archive_Record_ID",
    "Deletion_Status",
    "Firebase_Cleanup_Status",
    "Email_Reuse_Allowed"
  ]);

  const employeeId = normalizeEmployeeId_(
    lv[l.Employee_ID]
  );

  const archiveRecordId = deletedArchiveText_(
    lv[l.Archive_Record_ID]
  );

  const firebaseUid = deletedArchiveText_(
    lv[l.Firebase_UID]
  );

  const email = deletedArchiveText_(
    lv[l.Email]
  ).toLowerCase();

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

  if (!employeeId || !archiveRecordId || !firebaseUid || !email) {
    throw new Error(
      "Required ledger linkage is incomplete. Audit stopped."
    );
  }

  // Read all existing access-log rows.
  const lastRow = accessSheet.getLastRow();
  const accessMap = getHeaderMap_(accessSheet);

  requireColumns_(accessMap, [
    "Access_ID",
    "Timestamp",
    "Actor_User_ID",
    "Actor_Role",
    "Action",
    "Archive_Record_ID",
    "Employee_ID",
    "Details"
  ]);

  const accessRows = lastRow >= 2
    ? accessSheet.getRange(
        2,
        1,
        lastRow - 1,
        accessSheet.getLastColumn()
      ).getValues()
    : [];

  // Match the audit event to the exact employee and archive record.
  const matchingEvents = accessRows.filter(row => {
    return (
      deletedArchiveText_(row[accessMap.Action]) ===
        cfg.EXPECTED_ACTION &&
      deletedArchiveText_(row[accessMap.Archive_Record_ID]) ===
        archiveRecordId &&
      normalizeEmployeeId_(row[accessMap.Employee_ID]) ===
        employeeId
    );
  });

  const exactlyOneMatchingEvent =
    matchingEvents.length === 1;

  let eventChecks = {
    eventFound: matchingEvents.length > 0,
    exactlyOneMatchingEvent: exactlyOneMatchingEvent,
    actorIsDeveloper: false,
    actionMatches: false,
    archiveReferenceMatches: false,
    employeeReferenceMatches: false,
    detailsAreValidJson: false,
    phaseMatches: false,
    evidenceTypeMatches: false,
    firebaseLookupVerified: false,
    firebaseIdentityExists: false,
    readOnlyFirebaseOperation: false,
    noSourceChangesReported: false,
    noLedgerChangesReported: false,
    noFirebaseChangesReported: false,
    noSessionChangesReported: false,
    noPayrollOrAttendanceChangesReported: false,
    emailReuseRemainsDisabledInEvidence: false,
    noSensitiveIdentityDataInDetails: false
  };

  let sanitizedEvidence = null;

  if (exactlyOneMatchingEvent) {
    const row = matchingEvents[0];

    const actorUserId = deletedArchiveText_(
      row[accessMap.Actor_User_ID]
    );

    const action = deletedArchiveText_(
      row[accessMap.Action]
    );

    const eventArchiveId = deletedArchiveText_(
      row[accessMap.Archive_Record_ID]
    );

    const eventEmployeeId = normalizeEmployeeId_(
      row[accessMap.Employee_ID]
    );

    const detailsText = deletedArchiveText_(
      row[accessMap.Details]
    );

    eventChecks.actorIsDeveloper =
      actorUserId === developer.userId;

    eventChecks.actionMatches =
      action === cfg.EXPECTED_ACTION;

    eventChecks.archiveReferenceMatches =
      eventArchiveId === archiveRecordId;

    eventChecks.employeeReferenceMatches =
      eventEmployeeId === employeeId;

    let details = null;

    try {
      details = JSON.parse(detailsText);
      eventChecks.detailsAreValidJson = true;
    } catch (error) {
      details = null;
    }

    if (details && typeof details === "object") {
      eventChecks.phaseMatches =
        details.phase === cfg.EXPECTED_PHASE;

      eventChecks.evidenceTypeMatches =
        details.evidenceType === cfg.EXPECTED_EVIDENCE_TYPE;

      eventChecks.firebaseLookupVerified =
        details.lookupVerified === true;

      eventChecks.firebaseIdentityExists =
        details.firebaseIdentityExists === true;

      eventChecks.readOnlyFirebaseOperation =
        details.readOnlyFirebaseOperation === true;

      eventChecks.noSourceChangesReported =
        details.sourceRecordsChanged === 0;

      eventChecks.noLedgerChangesReported =
        details.ledgerRowsChanged === 0;

      eventChecks.noFirebaseChangesReported =
        details.firebaseIdentitiesChanged === 0;

      eventChecks.noSessionChangesReported =
        details.sessionsChanged === 0;

      eventChecks.noPayrollOrAttendanceChangesReported =
        details.payrollOrAttendanceChanged === false;

      eventChecks.emailReuseRemainsDisabledInEvidence =
        details.emailReuseAllowed === false;

      // Inspect the serialized details without logging its contents.
      // Do not expose UID, email, token, or provider response.
      const serialized = JSON.stringify(details);

      const containsFirebaseUid =
        serialized.includes(firebaseUid);

      const containsEmail =
        serialized.toLowerCase().includes(email);

      const containsEmailAddress =
        /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(serialized);

      const containsTokenField =
        /"(sessionToken|idToken|accessToken|refreshToken|token|password|passwordHash|salt)"\s*:/i
          .test(serialized);

      const containsRawProviderResponse =
        /"(rawResponse|providerResponse|firebaseResponse|identityToolkitResponse)"\s*:/i
          .test(serialized);

      eventChecks.noSensitiveIdentityDataInDetails =
        !containsFirebaseUid &&
        !containsEmail &&
        !containsEmailAddress &&
        !containsTokenField &&
        !containsRawProviderResponse;

      sanitizedEvidence = {
        phase: details.phase,
        evidenceType: details.evidenceType,
        lookupVerified: details.lookupVerified,
        firebaseIdentityExists: details.firebaseIdentityExists,
        firebaseEmailVerified:
          typeof details.firebaseEmailVerified === "boolean"
            ? details.firebaseEmailVerified
            : null,
        firebaseAccountDisabled:
          typeof details.firebaseAccountDisabled === "boolean"
            ? details.firebaseAccountDisabled
            : null,
        readOnlyFirebaseOperation:
          details.readOnlyFirebaseOperation
      };
    }
  }

  // Confirm the live ledger state independently.
  const ledgerChecks = {
    deletionJobStillMatches:
      deletedArchiveText_(lv[l.Deletion_Job_ID]) ===
      cfg.DELETION_JOB_ID,

    deletionStillPending:
      deletionStatus === "PENDING_FIREBASE_CLEANUP",

    firebaseCleanupStillPending:
      cleanupStatus === "PENDING",

    emailReuseStillDisabled:
      emailReuseAllowed === false
  };

  const allEventChecksPassed =
    Object.keys(eventChecks).every(
      key => eventChecks[key] === true
    );

  const allLedgerChecksPassed =
    Object.keys(ledgerChecks).every(
      key => ledgerChecks[key] === true
    );

  const phase3CPassed =
    readiness.auditPassed === true;

  const auditPassed =
    phase3CPassed &&
    allEventChecksPassed &&
    allLedgerChecksPassed;

  // Return only sanitized audit findings.
  // Never return Firebase UID, email, or raw Details contents.
  const report = {
    ok: true,
    phase: "4D",
    auditType: "FIREBASE_VERIFICATION_EVIDENCE_AUDIT",
    readOnly: true,
    auditPassed: auditPassed,

    deletionJobId: cfg.DELETION_JOB_ID,
    employeeId: employeeId,
    archiveRecordId: archiveRecordId,

    phase3CReadinessPassed: phase3CPassed,

    evidenceAudit: {
      matchingVerificationEvents: matchingEvents.length,
      checks: eventChecks,
      sanitizedEvidence: sanitizedEvidence
    },

    ledgerStateChecks: ledgerChecks,

    changes: phase4DNoChanges_(),

    authorization: phase4DNoAuthorization_(),

    nextStep: auditPassed
      ? "Phase 4D evidence audit passed. Verification evidence is present and consistent. This is not authorization or execution of permanent deletion."
      : "Phase 4D audit failed. Do not proceed. Review failed checks before any further work."
  };

  Logger.log(
    "STIKI ACCOUNT DELETION EVIDENCE AUDIT (PHASE 4D — READ ONLY)"
  );

  Logger.log(JSON.stringify(report, null, 2));

  return report;
}


function phase4DNoChanges_() {
  return {
    employeeRecordsChanged: 0,
    userRecordsChanged: 0,
    ledgerRowsChanged: 0,
    archiveRowsChanged: 0,
    firebaseIdentitiesChanged: 0,
    sessionsChanged: 0,
    payrollOrAttendanceChanged: false
  };
}


function phase4DNoAuthorization_() {
  return {
    firebaseDeletionAuthorized: false,
    permanentDeletionAuthorized: false,
    permanentDeletionPerformed: false,
    emailReuseAllowed: false
  };
}

