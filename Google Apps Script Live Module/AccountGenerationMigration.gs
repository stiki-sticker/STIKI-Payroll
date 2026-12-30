/**
 * STIKI Payroll - Account Generation Migration
 *
 * Run once before deploying generation-enforced login/session code.
 * Assigns immutable UUID generations to existing Users rows and binds only
 * legacy blank-generation sessions. Existing mismatched sessions are revoked.
 * Does not change IDs, credentials, employee records, or payroll data.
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

    // Validate duplicate IDs and generations before changing account data.
    userRows.forEach(function(row) {
      const userId = String(row[userMap.User_ID] || "").trim();
      if (!userId) return;
      if (Object.prototype.hasOwnProperty.call(generationByUser, userId)) {
        throw new Error("Duplicate User_ID detected; migration stopped before changing account data.");
      }
      const generation = String(row[userMap.Account_Generation] || "").trim();
      if (generation) {
        if (usedGenerations[generation]) {
          throw new Error("Duplicate Account_Generation detected; migration stopped before changing account data.");
        }
        usedGenerations[generation] = true;
      }
      generationByUser[userId] = generation;
    });

    // Assign a unique immutable generation to accounts that do not have one.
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

    const sessionLast = sessions.getLastRow();
    let sessionsBound = 0;
    let sessionsRevoked = 0;
    if (sessionLast >= 2) {
      const rows = sessions.getRange(2, 1, sessionLast - 1, sessions.getLastColumn()).getValues();
      rows.forEach(function(row, index) {
        const rowNumber = index + 2;
        const userId = String(row[sessionMap.User_ID] || "").trim();
        const existing = String(row[sessionMap.Account_Generation] || "").trim();
        const revoked = row[sessionMap.Revoked_At];

        // Invalid/orphaned rows must never be carried into a future account.
        const generation = userId ? generationByUser[userId] : "";
        if (!generation || (existing && existing !== generation)) {
          if (!revoked) {
            sessions.getRange(rowNumber, sessionMap.Revoked_At + 1).setValue(new Date());
            sessionsRevoked++;
          }
          return;
        }

        // Only bind legacy sessions with an empty generation. Never overwrite
        // a non-empty generation, because it may belong to a previous account.
        if (!existing) {
          sessions.getRange(rowNumber, sessionMap.Account_Generation + 1).setValue(generation);
          sessionsBound++;
        }
      });
    }

    SpreadsheetApp.flush();

    // Read-back verification: every user with an ID must now have a generation.
    const verifiedUsers = users.getLastRow() >= 2
      ? users.getRange(2, 1, users.getLastRow() - 1, users.getLastColumn()).getValues()
      : [];
    verifiedUsers.forEach(function(row) {
      if (String(row[userMap.User_ID] || "").trim() &&
          !String(row[userMap.Account_Generation] || "").trim()) {
        throw new Error("Verification failed: a user account is missing Account_Generation.");
      }
    });

    return {
      ok: true,
      usersAssignedGeneration: usersUpdated,
      sessionsBoundToGeneration: sessionsBound,
      sessionsRevokedAsOrphanOrMismatch: sessionsRevoked,
      existingUserIdsChanged: 0,
      credentialsChanged: 0,
      payrollRecordsChanged: 0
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
