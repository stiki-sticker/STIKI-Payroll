/**
 * STIKI Payroll - Account Generation Migration
 *
 * Run once before deploying the generation-enforced login/session code.
 * Assigns immutable UUID generations to existing Users rows and stamps
 * existing Sessions with the matching generation. Does not change IDs,
 * credentials, employee records, or payroll data.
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
    requireColumns_(sessionMap, ["User_ID", "Account_Generation"]);

    const userLast = users.getLastRow();
    const generationByUser = Object.create(null);
    const usedGenerations = Object.create(null);
    let usersUpdated = 0;
    const userRows = userLast >= 2
      ? users.getRange(2, 1, userLast - 1, users.getLastColumn()).getValues()
      : [];

    // Validate all existing IDs and generations before writing anything.
    userRows.forEach(function(row) {
      const userId = String(row[userMap.User_ID] || "").trim();
      if (!userId) return;
      if (generationByUser[userId] !== undefined) {
        throw new Error("Duplicate User_ID detected; migration stopped before changing account data.");
      }
      const generation = String(row[userMap.Account_Generation] || "").trim();
      if (generation) {
        if (usedGenerations[generation]) {
          throw new Error("Duplicate Account_Generation detected; migration stopped before changing account data.");
        }
        usedGenerations[generation] = true;
        generationByUser[userId] = generation;
      } else {
        generationByUser[userId] = "";
      }
    });

    // Assign unique UUIDs only after validation has passed.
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

    const sessionLast = sessions.getLastRow();
    let sessionsUpdated = 0;
    if (sessionLast >= 2) {
      const rows = sessions.getRange(2, 1, sessionLast - 1, sessions.getLastColumn()).getValues();
      rows.forEach(function(row, index) {
        const userId = String(row[sessionMap.User_ID] || "").trim();
        if (!userId) return;
        const generation = generationByUser[userId];
        if (!generation) {
          // Orphan sessions cannot authenticate; revoke them rather than
          // associating them with a future account.
          const revokedIndex = sessionMap.Revoked_At;
          if (revokedIndex !== undefined && !row[revokedIndex]) {
            sessions.getRange(index + 2, revokedIndex + 1).setValue(new Date());
          }
          return;
        }
        const existing = String(row[sessionMap.Account_Generation] || "").trim();
        if (existing !== generation) {
          sessions.getRange(index + 2, sessionMap.Account_Generation + 1).setValue(generation);
          sessionsUpdated++;
        }
      });
    }

    SpreadsheetApp.flush();
    return {
      ok: true,
      usersAssignedGeneration: usersUpdated,
      sessionsBoundToGeneration: sessionsUpdated,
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
