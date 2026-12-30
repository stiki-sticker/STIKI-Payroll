/**
 * STIKI Payroll - User ID Format Migration
 *
 * Converts existing Users.User_ID values to STIKI-#### identifiers.
 * The employee's Firebase UID, email, password, Employee_ID, role and status
 * are not changed.
 *
 * SAFETY:
 * 1. Run previewUserIdMigration() first.
 * 2. Review the mapping and reference counts.
 * 3. Run migrateUserIdsToStikiFormat() only after reviewing the preview.
 * 4. The migration creates a full spreadsheet backup before writing.
 *
 * The migration updates matching old IDs wherever they appear in spreadsheet
 * cell values, including Sessions and Audit_Logs, so existing session rows
 * and historical references continue to point to the same accounts.
 * Formula cells are never modified.
 */

function buildUserIdMigrationPlan_() {
  const ss = getDatabase_();
  const users = ss.getSheetByName(APP_CONFIG.SHEETS.USERS);

  if (!users) throw new Error("Users sheet was not found.");

  const userMap = getHeaderMap_(users);
  requireColumns_(userMap, ["User_ID", "Employee_ID"]);

  const lastRow = users.getLastRow();
  if (lastRow < 2) {
    return {
      spreadsheet: ss,
      mapping: {},
      accounts: [],
      references: [],
      nextSequence: 1
    };
  }

  const rows = users.getRange(2, 1, lastRow - 1, users.getLastColumn()).getValues();
  const seenOld = {};
  const seenNew = {};
  const accounts = [];
  let maxSequence = 0;

  rows.forEach(function(row, index) {
    const oldId = String(row[userMap.User_ID] || "").trim();
    if (!oldId) {
      throw new Error("Blank User_ID found in Users row " + (index + 2) + ".");
    }
    if (seenOld[oldId]) {
      throw new Error("Duplicate User_ID found: " + oldId + ". Resolve duplicates before migration.");
    }
    seenOld[oldId] = true;

    const match = oldId.match(/^STIKI-(\d{4,})$/i);
    if (match) {
      const normalized = "STIKI-" + match[1];
      if (seenNew[normalized]) {
        throw new Error("Duplicate STIKI User_ID found: " + normalized + ".");
      }
      seenNew[normalized] = true;
      maxSequence = Math.max(maxSequence, Number(match[1]));
      accounts.push({
        rowNumber: index + 2,
        oldId: oldId,
        newId: normalized,
        employeeId: String(row[userMap.Employee_ID] || "").trim(),
        alreadyStandard: oldId === normalized
      });
    } else {
      accounts.push({
        rowNumber: index + 2,
        oldId: oldId,
        newId: "",
        employeeId: String(row[userMap.Employee_ID] || "").trim(),
        alreadyStandard: false
      });
    }
  });

  // Preserve valid STIKI IDs and allocate new IDs to all legacy IDs.
  let sequence = maxSequence + 1;
  accounts.forEach(function(account) {
    if (account.newId) return;

    let candidate;
    do {
      candidate = "STIKI-" + String(sequence).padStart(4, "0");
      sequence++;
    } while (seenNew[candidate]);

    account.newId = candidate;
    seenNew[candidate] = true;
  });

  const mapping = {};
  accounts.forEach(function(account) {
    if (account.oldId !== account.newId) {
      mapping[account.oldId] = account.newId;
    }
  });

  const references = [];
  const oldIds = Object.keys(mapping);
  const sheets = ss.getSheets();

  sheets.forEach(function(sheet) {
    const range = sheet.getDataRange();
    if (!range) return;

    const values = range.getValues();
    const formulas = range.getFormulas();
    let matchCount = 0;

    for (let r = 0; r < values.length; r++) {
      for (let c = 0; c < values[r].length; c++) {
        if (formulas[r][c]) continue;

        const value = values[r][c];
        if (typeof value !== "string" || !value) continue;

        let updated = value;
        oldIds.forEach(function(oldId) {
          if (updated.indexOf(oldId) !== -1) {
            updated = updated.split(oldId).join(mapping[oldId]);
          }
        });

        if (updated !== value) matchCount++;
      }
    }

    if (matchCount) {
      references.push({
        sheet: sheet.getName(),
        cellsToUpdate: matchCount
      });
    }
  });

  return {
    spreadsheet: ss,
    mapping: mapping,
    accounts: accounts,
    references: references,
    nextSequence: sequence
  };
}

/**
 * Read-only preview. Run this first and inspect the execution log/result.
 */
function previewUserIdMigration() {
  const plan = buildUserIdMigrationPlan_();

  const result = {
    ok: true,
    mode: "PREVIEW_ONLY",
    spreadsheetName: plan.spreadsheet.getName(),
    accountCount: plan.accounts.length,
    accountsAlreadyStandard: plan.accounts.filter(function(a) {
      return a.oldId === a.newId;
    }).length,
    accountsToConvert: Object.keys(plan.mapping).length,
    mapping: plan.mapping,
    referenceCountsBySheet: plan.references,
    totalCellsToUpdate: plan.references.reduce(function(total, item) {
      return total + item.cellsToUpdate;
    }, 0),
    note: "No spreadsheet data was changed. Review the mapping before running the migration."
  };

  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * Applies the migration after creating a complete spreadsheet backup.
 * Run only after previewUserIdMigration() has been reviewed.
 */
function migrateUserIdsToStikiFormat() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const plan = buildUserIdMigrationPlan_();
    const oldIds = Object.keys(plan.mapping);

    if (!oldIds.length) {
      return {
        ok: true,
        message: "All account IDs already use the STIKI-#### format.",
        convertedAccounts: 0
      };
    }

    const timestamp = Utilities.formatDate(
      new Date(),
      Session.getScriptTimeZone() || "Asia/Manila",
      "yyyyMMdd-HHmmss"
    );
    const backupName = plan.spreadsheet.getName() +
      " - Backup before STIKI User ID migration - " + timestamp;

    const backupFile = DriveApp
      .getFileById(plan.spreadsheet.getId())
      .makeCopy(backupName);

    // Build every cell update before writing any changes.
    const updates = [];
    plan.spreadsheet.getSheets().forEach(function(sheet) {
      const range = sheet.getDataRange();
      const values = range.getValues();
      const formulas = range.getFormulas();

      for (let r = 0; r < values.length; r++) {
        for (let c = 0; c < values[r].length; c++) {
          if (formulas[r][c]) continue;

          const value = values[r][c];
          if (typeof value !== "string" || !value) continue;

          let updated = value;
          oldIds.forEach(function(oldId) {
            if (updated.indexOf(oldId) !== -1) {
              updated = updated.split(oldId).join(plan.mapping[oldId]);
            }
          });

          if (updated !== value) {
            updates.push({
              sheet: sheet,
              row: r + 1,
              column: c + 1,
              value: updated
            });
          }
        }
      }
    });

    // Apply only changed cells; formulas and unrelated values remain intact.
    updates.forEach(function(update) {
      update.sheet.getRange(update.row, update.column).setValue(update.value);
    });

    // Verify that every account now has a unique STIKI identifier.
    const users = plan.spreadsheet.getSheetByName(APP_CONFIG.SHEETS.USERS);
    const userMap = getHeaderMap_(users);
    const finalRows = users.getRange(
      2, 1, Math.max(users.getLastRow() - 1, 0), users.getLastColumn()
    ).getValues();

    const finalIds = {};
    finalRows.forEach(function(row) {
      const id = String(row[userMap.User_ID] || "").trim();
      if (!/^STIKI-\d{4,}$/.test(id)) {
        throw new Error("Post-migration verification failed: invalid User_ID " + id + ".");
      }
      if (finalIds[id]) {
        throw new Error("Post-migration verification failed: duplicate User_ID " + id + ".");
      }
      finalIds[id] = true;
    });

    const result = {
      ok: true,
      message: "User ID migration completed and verified.",
      convertedAccounts: oldIds.length,
      updatedCells: updates.length,
      backupSpreadsheetName: backupName,
      backupFileId: backupFile.getId(),
      mapping: plan.mapping
    };

    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    lock.releaseLock();
  }
}
