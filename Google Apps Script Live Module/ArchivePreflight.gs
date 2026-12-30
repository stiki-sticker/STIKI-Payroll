/**
 * STIKI Payroll - Archive Service
 *
 * Copies eligible historical rows to the restricted archive spreadsheet.
 * Before source deletion, the service checks:
 * 1. Eligible source rows have unique, non-empty record IDs.
 * 2. Destination headers match the source headers.
 * 3. Existing archive IDs have identical full-row contents.
 * 4. Newly copied rows match the source across every column.
 *
 * Trigger installation remains a separate manual action.
 */

const ARCHIVE_CONFIG = Object.freeze({
  PROPERTY_KEY: "STIKI_ARCHIVE_SPREADSHEET_ID",
  ATTENDANCE_DAYS: 15,
  AUDIT_DAYS: 30
});

function createArchiveDatabase() {
  const properties = PropertiesService.getScriptProperties();
  const existingId = properties.getProperty(ARCHIVE_CONFIG.PROPERTY_KEY);
  if (existingId) {
    const existing = SpreadsheetApp.openById(existingId);
    return { ok: true, alreadyConfigured: true, spreadsheetId: existingId, url: existing.getUrl() };
  }

  const archive = SpreadsheetApp.create("STIKI Payroll - Restricted Archives");
  const first = archive.getSheets()[0];
  first.setName("Archive_Readme");
  first.getRange(1, 1, 4, 2).setValues([
    ["STIKI Payroll Archive", "Restricted historical records"],
    ["Created", new Date()],
    ["Access", "Limit sharing to authorized STIKI administrators."],
    ["Integrity", "Rows are copied and verified before removal from the active database."]
  ]);
  first.setFrozenRows(1);
  first.autoResizeColumns(1, 2);
  properties.setProperty(ARCHIVE_CONFIG.PROPERTY_KEY, archive.getId());

  return { ok: true, alreadyConfigured: false, spreadsheetId: archive.getId(), url: archive.getUrl() };
}

function getArchiveDatabase_() {
  const id = PropertiesService.getScriptProperties().getProperty(ARCHIVE_CONFIG.PROPERTY_KEY);
  if (!id) throw new Error("Archive database is not configured. Run createArchiveDatabase() first.");
  return SpreadsheetApp.openById(id);
}

function handleArchiveApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const actor = requireAdminOrDeveloper_(user);

  if (action === "getArchiveStatus") return getArchiveStatus_();

  if (action === "runArchiveNow") {
    const category = String(body.category || "").trim().toUpperCase();
    if (!["ATTENDANCE", "LEAVE", "AUDIT_LOGS"].includes(category)) {
      throw new Error("Invalid archive category.");
    }
    const result = runArchiveCategory_(category, actor.userId);
    writeAuditLog_(actor.userId, actor.role, "RUN_ARCHIVE", "ARCHIVE", result.archiveId || category, result);
    return result;
  }

  throw new Error("Archive action not available.");
}

function checkArchiveStatus() {
  return getArchiveStatus_();
}

function getArchiveStatus_() {
  const id = PropertiesService.getScriptProperties().getProperty(ARCHIVE_CONFIG.PROPERTY_KEY);
  const result = {
    ok: true,
    configured: Boolean(id),
    spreadsheetId: id || "",
    policies: [
      { category: "ATTENDANCE", sourceSheet: APP_CONFIG.SHEETS.ATTENDANCE_EVENTS, retentionDays: 15 },
      { category: "LEAVE", sourceSheet: APP_CONFIG.SHEETS.LEAVE_RECORDS, retention: "Closed records ending more than one calendar month ago" },
      { category: "AUDIT_LOGS", sourceSheet: APP_CONFIG.SHEETS.AUDIT_LOGS, retentionDays: 30 }
    ]
  };
  if (id) result.url = SpreadsheetApp.openById(id).getUrl();
  return result;
}

function runArchiveCategory_(category, actorUserId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  const startedAt = new Date();
  const runId = Utilities.getUuid();
  let archiveId = "";
  let copied = 0;
  let removed = 0;

  try {
    const sourceName = archiveSourceSheetName_(category);
    if (!sourceName) throw new Error("Unsupported archive category: " + category);

    const source = getSheet_(sourceName);
    const sourceMap = getHeaderMap_(source);
    const keyColumn = archiveKeyColumn_(category);
    if (sourceMap[keyColumn] === undefined) throw new Error("Missing source key column: " + keyColumn);

    const archive = getArchiveDatabase_();
    archiveId = archive.getId();

    const cutoff = archiveCutoff_(category, new Date());
    const lastRow = source.getLastRow();
    const lastColumn = source.getLastColumn();
    if (lastColumn < 1) throw new Error("Source sheet has no header columns.");

    const headers = source.getRange(1, 1, 1, lastColumn).getValues()[0];
    const rows = lastRow > 1
      ? source.getRange(2, 1, lastRow - 1, lastColumn).getValues()
      : [];
    const eligible = [];
    const sourceKeyRows = Object.create(null);

    rows.forEach(function (row, index) {
      if (!archiveRowEligible_(category, row, sourceMap, cutoff)) return;

      const key = String(row[sourceMap[keyColumn]] || "").trim();
      if (!key) throw new Error("Cannot archive a row with an empty " + keyColumn + ".");
      if (sourceKeyRows[key]) {
        throw new Error("Duplicate eligible source key " + key + "; no source rows were removed.");
      }

      sourceKeyRows[key] = true;
      eligible.push({ rowNumber: index + 2, key: key, values: row });
    });

    if (!eligible.length) {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "NO_DATA", 0, 0, archiveId,
        "No records met the retention rule.");
      return { ok: true, category: category, copied: 0, removed: 0, message: "No eligible records." };
    }

    const period = Utilities.formatDate(cutoff, APP_CONFIG.TIME_ZONE, "yyyy_MM");
    const archiveSheetName = category + "_" + period;
    let destination = archive.getSheetByName(archiveSheetName);

    if (!destination) {
      destination = archive.insertSheet(archiveSheetName);
      destination.getRange(1, 1, 1, headers.length).setValues([headers]);
      destination.setFrozenRows(1);
    } else {
      const destinationLastColumn = destination.getLastColumn();
      if (destinationLastColumn !== lastColumn) {
        throw new Error("Archive destination column count mismatch: " + archiveSheetName);
      }
      const existingHeaders = destination
        .getRange(1, 1, 1, destinationLastColumn).getDisplayValues()[0];
      if (JSON.stringify(existingHeaders) !== JSON.stringify(headers.map(String))) {
        throw new Error("Archive destination header mismatch: " + archiveSheetName);
      }
    }

    const destinationMap = getHeaderMap_(destination);
    const destinationKeyIndex = destinationMap[keyColumn];
    if (destinationKeyIndex === undefined) {
      throw new Error("Archive destination is missing key column " + keyColumn + ".");
    }

    const destinationLastRow = destination.getLastRow();
    const destinationRows = destinationLastRow > 1
      ? destination.getRange(2, 1, destinationLastRow - 1, lastColumn).getValues()
      : [];
    const destinationByKey = Object.create(null);

    destinationRows.forEach(function (row) {
      const key = String(row[destinationKeyIndex] || "").trim();
      if (!key) return;
      if (destinationByKey[key]) {
        throw new Error("Duplicate key already exists in archive: " + key + ". No source rows were removed.");
      }
      destinationByKey[key] = row;
    });

    // Existing IDs are reusable only when every column matches the source row.
    const toCopy = [];
    eligible.forEach(function (item) {
      const existing = destinationByKey[item.key];
      if (existing) {
        if (!archiveRowsEqual_(item.values, existing)) {
          throw new Error(
            "Archive record conflict for " + item.key +
            ": the existing archived row differs from the source. No source rows were removed."
          );
        }
      } else {
        toCopy.push(item);
      }
    });

    if (toCopy.length) {
      const firstRow = destination.getLastRow() + 1;
      destination.getRange(firstRow, 1, toCopy.length, lastColumn)
        .setValues(toCopy.map(function (item) { return item.values; }));
      SpreadsheetApp.flush();
      copied = toCopy.length;
    }

    // Read the destination again and verify the full contents of every eligible row.
    const verifyLastRow = destination.getLastRow();
    const verifyRows = verifyLastRow > 1
      ? destination.getRange(2, 1, verifyLastRow - 1, lastColumn).getValues()
      : [];
    const verifiedByKey = Object.create(null);

    verifyRows.forEach(function (row) {
      const key = String(row[destinationKeyIndex] || "").trim();
      if (!key) return;
      if (verifiedByKey[key]) {
        throw new Error("Duplicate key found during archive verification: " + key + ".");
      }
      verifiedByKey[key] = row;
    });

    const verificationFailures = [];
    eligible.forEach(function (item) {
      const archivedRow = verifiedByKey[item.key];
      if (!archivedRow || !archiveRowsEqual_(item.values, archivedRow)) {
        verificationFailures.push(item.key);
      }
    });

    if (verificationFailures.length) {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "VERIFICATION_FAILED",
        copied, 0, archiveId, "Full-row verification failed for: " + verificationFailures.slice(0, 20).join(", "));
      throw new Error("Full-row archive verification failed. Source records were not removed.");
    }

    const archiveRecordId = "ARC-" + runId;
    appendArchiveIndex_(archiveRecordId, category, sourceName, archiveId,
      archiveSheetName, eligible, startedAt, actorUserId);

    // Delete source rows bottom-up only after every eligible row is fully verified.
    eligible.map(function (item) { return item.rowNumber; })
      .sort(function (a, b) { return b - a; })
      .forEach(function (rowNumber) {
        source.deleteRow(rowNumber);
        removed++;
      });

    writeArchiveRunLog_(runId, category, startedAt, new Date(), "COMPLETED",
      copied, removed, archiveId,
      "Full-row verification passed for " + eligible.length + " records in " + archiveSheetName + ".");

    return {
      ok: true,
      category: category,
      archiveId: archiveRecordId,
      archiveSpreadsheetId: archiveId,
      archiveSheetName: archiveSheetName,
      copied: copied,
      removed: removed,
      alreadyPresent: eligible.length - copied,
      verification: "FULL_ROW_MATCH",
      message: "Full-row archive verification passed; eligible source rows removed."
    };
  } catch (error) {
    try {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "FAILED",
        copied, 0, archiveId, String(error.message || error));
    } catch (logError) {
      console.error("Could not write archive failure log: " + logError);
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}

/** Compare complete row values, normalizing Date objects and blank cells. */
function archiveRowsEqual_(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (archiveCellValue_(left[i]) !== archiveCellValue_(right[i])) return false;
  }
  return true;
}

function archiveCellValue_(value) {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date) return "DATE:" + value.getTime();
  if (typeof value === "number") return "NUMBER:" + String(value);
  if (typeof value === "boolean") return "BOOLEAN:" + String(value);
  return "STRING:" + String(value);
}

function archiveSourceSheetName_(category) {
  return ({
    ATTENDANCE: APP_CONFIG.SHEETS.ATTENDANCE_EVENTS,
    LEAVE: APP_CONFIG.SHEETS.LEAVE_RECORDS,
    AUDIT_LOGS: APP_CONFIG.SHEETS.AUDIT_LOGS
  })[category];
}

function archiveKeyColumn_(category) {
  return ({
    ATTENDANCE: "Event_ID",
    LEAVE: "Leave_ID",
    AUDIT_LOGS: "Log_ID"
  })[category];
}

function archiveCutoff_(category, now) {
  const cutoff = new Date(now.getTime());
  if (category === "ATTENDANCE") {
    cutoff.setDate(cutoff.getDate() - ARCHIVE_CONFIG.ATTENDANCE_DAYS);
  } else if (category === "LEAVE") {
    const day = cutoff.getDate();
    cutoff.setDate(1);
    cutoff.setMonth(cutoff.getMonth() - 1);
    const lastDay = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate();
    cutoff.setDate(Math.min(day, lastDay));
  } else if (category === "AUDIT_LOGS") {
    cutoff.setDate(cutoff.getDate() - ARCHIVE_CONFIG.AUDIT_DAYS);
  } else {
    throw new Error("Unknown archive category: " + category);
  }
  return cutoff;
}

function archiveRowEligible_(category, row, map, cutoff) {
  let dateValue;
  if (category === "ATTENDANCE") {
    dateValue = row[map.Event_At];
  } else if (category === "LEAVE") {
    const status = String(row[map.Approval_Status] || "").trim().toUpperCase();
    if (!["APPROVED", "REJECTED", "CANCELLED", "CLOSED"].includes(status)) return false;
    dateValue = row[map.End_Date];
  } else if (category === "AUDIT_LOGS") {
    dateValue = row[map.Timestamp];
  } else {
    return false;
  }
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  return !isNaN(date.getTime()) && date.getTime() < cutoff.getTime();
}

function appendArchiveIndex_(archiveRecordId, category, sourceName, archiveId,
  archiveSheetName, eligible, archivedAt, actorUserId) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.ARCHIVE_INDEX);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Archive_ID", "Data_Category", "Source_Sheet", "Archive_Spreadsheet_ID",
    "Archive_Sheet_Name", "Period_Start", "Period_End", "Record_Count",
    "Archived_At", "Archived_By", "Verification_Status", "Notes"
  ]);

  const existing = sheet.getLastRow() > 1
    ? sheet.getRange(2, map.Archive_ID + 1, sheet.getLastRow() - 1, 1).getDisplayValues().flat()
    : [];
  if (existing.includes(archiveRecordId)) return;

  const sourceMap = getHeaderMap_(getSheet_(sourceName));
  const dateIndex = sourceMap[mapForSourceDate_(category)];
  const validDates = eligible.map(function (item) {
    const value = item.values[dateIndex];
    return value instanceof Date ? value : new Date(value);
  }).filter(function (date) {
    return !isNaN(date.getTime());
  }).sort(function (a, b) {
    return a - b;
  });

  const row = new Array(sheet.getLastColumn()).fill("");
  row[map.Archive_ID] = archiveRecordId;
  row[map.Data_Category] = category;
  row[map.Source_Sheet] = sourceName;
  row[map.Archive_Spreadsheet_ID] = archiveId;
  row[map.Archive_Sheet_Name] = archiveSheetName;
  row[map.Period_Start] = validDates.length ? validDates[0] : "";
  row[map.Period_End] = validDates.length ? validDates[validDates.length - 1] : "";
  row[map.Record_Count] = eligible.length;
  row[map.Archived_At] = archivedAt;
  row[map.Archived_By] = actorUserId || "SYSTEM";
  row[map.Verification_Status] = "VERIFIED";
  row[map.Notes] = "Full-row contents verified before source deletion.";
  sheet.appendRow(row);
}

function mapForSourceDate_(category) {
  return ({ ATTENDANCE: "Event_At", LEAVE: "End_Date", AUDIT_LOGS: "Timestamp" })[category];
}

function writeArchiveRunLog_(runId, jobName, startedAt, completedAt, status,
  copied, removed, archiveId, details) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.ARCHIVE_RUN_LOG);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Run_ID", "Job_Name", "Started_At", "Completed_At", "Status",
    "Records_Copied", "Records_Removed", "Archive_Spreadsheet_ID", "Details"
  ]);

  const row = new Array(sheet.getLastColumn()).fill("");
  row[map.Run_ID] = runId;
  row[map.Job_Name] = jobName;
  row[map.Started_At] = startedAt;
  row[map.Completed_At] = completedAt;
  row[map.Status] = status;
  row[map.Records_Copied] = copied;
  row[map.Records_Removed] = removed;
  row[map.Archive_Spreadsheet_ID] = archiveId || "";
  row[map.Details] = details || "";
  sheet.appendRow(row);
}

/** Scheduled daily runner. Trigger installation is a separate manual action. */
function runScheduledArchives() {
  const results = [];
  ["ATTENDANCE", "LEAVE", "AUDIT_LOGS"].forEach(function (category) {
    try {
      results.push(runArchiveCategory_(category, "SYSTEM"));
    } catch (error) {
      results.push({ ok: false, category: category, error: String(error.message || error) });
    }
  });
  return results;
}

function installArchiveTriggers() {
  const handler = "runScheduledArchives";
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === handler) ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger(handler).timeBased().everyDays(1).atHour(2).create();
  return {
    ok: true,
    handler: handler,
    schedule: "Daily around 2:00 AM; set the Apps Script project timezone to Asia/Manila."
  };
}
