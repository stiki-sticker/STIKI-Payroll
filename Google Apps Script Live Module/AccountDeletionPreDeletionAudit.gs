
/**
 * STIKI Payroll - Account Deletion Pre-Deletion Audit (Phase 4B)
 *
 * STRICTLY READ-ONLY.
 *
 * Reuses the established Phase 3C consistency audit to re-check:
 * - configured archive and required headers
 * - unique pending deletion ledger job
 * - Developer requester match
 * - email reuse remains disabled
 * - verified archive snapshot and SHA-256
 * - archive-to-ledger identity linkage
 * - Employee remains ARCHIVED and not permanently deleted
 * - linked STIKI User remains an INACTIVE EMPLOYEE
 * - current and archived email consistency
 *
 * IMPORTANT:
 * - This file does not call Firebase.
 * - Phase 3B Firebase lookup evidence is not persisted by the current
 *   implementation, so this audit does not claim to independently verify it.
 * - This file does not authorize or perform Firebase deletion.
 * - No spreadsheet, account, session, payroll, or attendance data is changed.
 *
 * Prerequisite:
 * AccountDeletionReadinessAudit.gs and its existing dependencies must
 * already be present in the Apps Script project.
 *
 * Runner:
 *   runAccountDeletionPreDeletionAuditForEmp003()
 */

const ACCOUNT_DELETION_PRE_DELETION_AUDIT_CONFIG = Object.freeze({
  DELETION_JOB_ID: "adce8aff-3770-4081-940e-dd9851798c2c",
  DEVELOPER_USER_ID: "STIKI-0001"
});


/**
 * Zero-argument Apps Script editor runner for the existing controlled test job.
 */
function runAccountDeletionPreDeletionAuditForEmp003() {
  const cfg = ACCOUNT_DELETION_PRE_DELETION_AUDIT_CONFIG;
  const developer = getUserById_(cfg.DEVELOPER_USER_ID);

  if (!developer) {
    throw new Error("The configured Developer account was not found.");
  }

  // The shared audit helper independently asserts that this is an active
  // Developer actor before reading the archive and source records.
  const actor = {
    userId: developer.userId,
    role: developer.role
  };

  const readiness = auditAccountDeletionReadinessReadOnly_(
    actor,
    cfg.DELETION_JOB_ID
  );

  const report = {
    ok: readiness.ok === true,
    phase: "4B",
    auditType: "PRE_DELETION_READINESS",
    readOnly: true,
    auditPassed: readiness.ok === true && readiness.auditPassed === true,
    readinessForFurtherReview:
      readiness.ok === true && readiness.readinessForFurtherReview === true,

    deletionJobId: readiness.deletionJobId,
    employeeId: readiness.employeeId,
    userId: readiness.userId,
    archiveRecordId: readiness.archiveRecordId,

    checks: readiness.checks || {},
    archiveSnapshotLinkChecks:
      readiness.archiveSnapshotLinkChecks || {},
    failedChecks: readiness.failedChecks || [],

    firebaseEvidence: {
      phase3BPreviouslyTested: true,
      phase3BResultPersistedInLedger: false,
      firebaseLookupPerformedByThisAudit: false,
      firebaseIdentityExistenceIndependentlyVerifiedNow: false,
      note:
        "The existing Phase 3B result was observed in the browser Console but is not stored as durable audit evidence. This Phase 4B audit does not contact Firebase and makes no claim about current Firebase identity state."
    },

    changes: {
      sourceRecordsChanged: 0,
      ledgerRowsChanged: 0,
      archiveRowsChanged: 0,
      firebaseIdentitiesChanged: 0,
      sessionsChanged: 0,
      payrollOrAttendanceChanged: false
    },

    authorization: {
      firebaseDeletionAuthorized: false,
      permanentDeletionPerformed: false,
      emailReuseAllowed: false
    },

    nextStep:
      readiness.ok === true && readiness.auditPassed === true
        ? "Phase 4B read-only consistency audit passed. This is readiness evidence only; it is not approval or execution of Firebase deletion. A separately designed and approved deletion control is still required."
        : "Phase 4B audit did not pass. Do not proceed to Firebase cleanup. Review failed checks first."
  };

  Logger.log(
    "STIKI ACCOUNT DELETION PRE-DELETION AUDIT (PHASE 4B — READ ONLY)"
  );
  Logger.log(JSON.stringify(report, null, 2));

  return report;
}
