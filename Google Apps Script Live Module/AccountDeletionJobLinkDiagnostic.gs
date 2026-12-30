
/**
 * STIKI PAYROLL
 * ACCOUNT DELETION JOB LINK DIAGNOSTIC
 *
 * READ-ONLY — NO SPREADSHEET OR ACCOUNT CHANGES.
 *
 * Runner:
 * runAccountDeletionJobLinkDiagnosticForEmp003()
 */

function runAccountDeletionJobLinkDiagnosticForEmp003() {
  const developer = getUserById_("STIKI-0001");

  if (!developer) {
    throw new Error("Developer account was not found.");
  }

  const actor = assertActor_({
    userId: developer.userId,
    role: developer.role
  });

  if (normalizeRole_(actor.role) !== APP_CONFIG.ROLES.DEVELOPER) {
    throw new Error("Developer authorization required.");
  }

  const deletionJobId =
    "adce8aff-3770-4081-940e-dd9851798c2c";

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
      deletionJobId
    );

    if (!ledger) {
      throw new Error("Unique deletion ledger record not found.");
    }

    const ledgerMap = ledger.map;
    const ledgerValues = ledger.values;

    const archiveRecordId = deletedArchiveText_(
      ledgerValues[ledgerMap.Archive_Record_ID]
    );

    const profile = deletedArchiveFindUniqueRecord_(
      profileSheet,
      "Archive_Record_ID",
      archiveRecordId
    );

    if (!profile) {
      throw new Error("Linked archive snapshot not found.");
    }

    const profileMap = profile.map;
    const profileValues = profile.values;

    const ledgerJobId = deletedArchiveText_(
      ledgerValues[ledgerMap.Deletion_Job_ID]
    );

    const archiveJobId = deletedArchiveText_(
      profileValues[profileMap.Deletion_Job_ID]
    );

    const report = {
      ok: true,
      readOnly: true,
      diagnostic: "ACCOUNT_DELETION_JOB_LINK",
      employeeId: deletedArchiveText_(
        ledgerValues[ledgerMap.Employee_ID]
      ),
      archiveRecordId: archiveRecordId,

      ledger: {
        deletionJobId: ledgerJobId,
        row: ledger.rowNumber
      },

      archive: {
        deletionJobId: archiveJobId,
        row: profile.rowNumber,
        verificationStatus: deletedArchiveText_(
          profileValues[profileMap.Verification_Status]
        )
      },

      checks: {
        ledgerJobIdMatchesRequested:
          ledgerJobId === deletionJobId,

        archiveJobIdPresent:
          Boolean(archiveJobId),

        archiveJobIdMatchesLedger:
          archiveJobId === ledgerJobId,

        archiveRecordLinkMatches:
          deletedArchiveText_(
            profileValues[profileMap.Archive_Record_ID]
          ) === archiveRecordId
      },

      changes: {
        sourceRecordsChanged: 0,
        ledgerRowsChanged: 0,
        archiveRowsChanged: 0,
        firebaseIdentitiesChanged: 0,
        sessionsChanged: 0
      }
    };

    Logger.log(
      "STIKI ACCOUNT DELETION JOB LINK DIAGNOSTIC"
    );

    Logger.log(JSON.stringify(report, null, 2));

    return report;

  } finally {
    lock.releaseLock();
  }
}
