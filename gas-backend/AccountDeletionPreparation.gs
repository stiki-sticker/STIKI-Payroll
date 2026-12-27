/**
 * STIKI Payroll - Account Deletion Preparation (Phase 1)
 *
 * READ-ONLY FOUNDATION.
 * This module does not delete Firebase identities, modify active records,
 * write the deletion ledger, or expose a public API action.
 *
 * It verifies that an archived employee is eligible for a later controlled
 * deletion workflow and that a matching, SHA-256-verified archive snapshot
 * already exists.
 */

/**
 * Manual Apps Script editor diagnostic.
 *
 * Run with:
 *   runAccountDeletionPreflight("EMP-xxx", "STIKI-0001")
 *
 * The second argument is the Developer's STIKI User_ID, not a password.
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
