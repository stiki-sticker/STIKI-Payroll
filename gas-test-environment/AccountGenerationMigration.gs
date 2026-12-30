/**
 * STIKI Payroll - Account Generation Migration
 *
 * Run once immediately before deploying generation-enforced login/session code.
 * Assigns immutable UUID generations to existing Users rows and revokes every
 * pre-migration session. Revoking all legacy sessions prevents a stale token
 * from being adopted by a newly generated account identity.
 *
 * Does not change User_IDs, credentials, employee records, or payroll data.
 */
function migrateAccountGenerations() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const users = getUsersSheet_();
    ensureAccountGenerationColumn_(users);
    const userMap = getHeaderMap_(users);
    requireColumns_(userMap, ["User_ID", "Account_Generation"]);

    const sessions = getSheet_(APP_CONFIG.SHEETS.SESSIONS);
    ensureAccountGenerationColumn_(sessions);
    const sessionMap = getHeaderMap_(sessions);
    requireColumns_(sessionMap, [
      "User_ID", "Account_Generation", "Revoked_At", "Token_Hash", "Expires_At"
    ]);

    const userLast = users.getLastRow();
    const generationByUser = Object.create(null);
    const usedGenerations = Object.create(null);
    let usersUpdated = 0;
    const userRows = userLast >= 2
      ? users.getRange(2, 1, userLast - 1, users.getLastColumn()).getValues()
      : [];

    // Validate duplicate IDs and generations before assigning any values.
    userRows.forEach(function(row) {
      const userId = String(row[userMap.User_ID] || "").trim();
      if (!userId) return;
      if (Object.prototype.hasOwnProperty.call(generationByUser, userId)) {
        throw new Error("Duplicate User_ID detected; migration stopped before assigning generations.");
      }
      const generation = String(row[userMap.Account_Generation] || "").trim();
      if (generation) {
        if (usedGenerations[generation]) {
          throw new Error("Duplicate Account_Generation detected; migration stopped before assigning generations.");
        }
        usedGenerations[generation] = true;
      }
      generationByUser[userId] = generation;
    });

    // Assign UUIDs only to accounts that do not already have a generation.
    userRows.forEach(function(row, index) {
      const userId = String(row[userMap.User_ID] || "").trim();
      if (!userId || generationByUser[userId]) return;
      let generation = Utilities.getUuid();
      while (usedGenerations[generation]) generation = Utilities.getUuid();
      usedGenerations[generation] = true;
      generationByUser[userId] = generation;
      users.getRange(index + 2, userMap.Account_Generation + 1).setValue(generation);
      usersUpdated++;
    });

    SpreadsheetApp.flush();

    // Revoke every pre-migration session. Do not bind old tokens to a new
    // generation: all users must authenticate again after the new deployment.
    const sessionLast = sessions.getLastRow();
    let sessionsRevoked = 0;
    if (sessionLast >= 2) {
      const rows = sessions.getRange(2, 1, sessionLast - 1, sessions.getLastColumn()).getValues();
      rows.forEach(function(row, index) {
        const rowNumber = index + 2;
        if (!row[sessionMap.Revoked_At]) {
          sessions.getRange(rowNumber, sessionMap.Revoked_At + 1).setValue(new Date());
          sessionsRevoked++;
        }
      });
    }

    SpreadsheetApp.flush();

    // Read-back verification for every account with a User_ID.
    const verifiedUsers = users.getLastRow() >= 2
      ? users.getRange(2, 1, users.getLastRow() - 1, users.getLastColumn()).getValues()
      : [];
    verifiedUsers.forEach(function(row) {
      if (String(row[userMap.User_ID] || "").trim() &&
          !String(row[userMap.Account_Generation] || "").trim()) {
        throw new Error("Verification failed: a user account is missing Account_Generation.");
      }
    });

    // Verify no legacy session remains unrevoked.
    const verifiedSessions = sessions.getLastRow() >= 2
      ? sessions.getRange(2, 1, sessions.getLastRow() - 1, sessions.getLastColumn()).getValues()
      : [];
    verifiedSessions.forEach(function(row) {
      if (row[sessionMap.Token_Hash] && !row[sessionMap.Revoked_At]) {
        throw new Error("Verification failed: an old session remains active.");
      }
    });

    return {
      ok: true,
      usersAssignedGeneration: usersUpdated,
      legacySessionsRevoked: sessionsRevoked,
      existingUserIdsChanged: 0,
      credentialsChanged: 0,
      employeeRecordsChanged: 0,
      payrollRecordsChanged: 0,
      usersMustSignInAgain: true
    };
  } finally {
    lock.releaseLock();
  }
}

/** Adds only the missing generation header; existing columns are untouched. */
function ensureAccountGenerationColumn_(sheet) {
  const map = getHeaderMap_(sheet);
  if (map.Account_Generation !== undefined) return;
  const nextColumn = sheet.getLastColumn() + 1;
  sheet.getRange(1, nextColumn).setValue("Account_Generation");
  SpreadsheetApp.flush();
}
