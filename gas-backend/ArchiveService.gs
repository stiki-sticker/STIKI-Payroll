/**
 * STIKI Payroll - Archive Service
 *
 * Archived rows are copied to a separate restricted spreadsheet.
 * Source rows are removed only after key-by-key verification succeeds.
 *
 * This file does not install triggers or create the archive spreadsheet
 * automatically. Run createArchiveDatabase() manually after review.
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
  if (!id) throw new Error("Archive database is not configured. Review and run createArchiveDatabase() first.");
  return SpreadsheetApp.openById(id);
}

function handleArchiveApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const actor = requireAdminOrDeveloper_(user);

  if (action === "getArchiveStatus") {
    return getArchiveStatus_();
  }

  if (action === "runArchiveNow") {
    const category = String(body.category || "").trim().toUpperCase();
    const allowed = ["ATTENDANCE", "LEAVE", "AUDIT_LOGS"];
    if (!allowed.includes(category)) throw new Error("Invalid archive category.");
    const result = runArchiveCategory_(category, actor.userId);
    writeAuditLog_(actor.userId, actor.role, "RUN_ARCHIVE", "ARCHIVE", result.archiveId || category, result);
    return result;
  }

  throw new Error("Archive action not available.");
}

/** Public manual diagnostic; safe to run from the Apps Script editor. */
function checkArchiveStatus() {
  return getArchiveStatus_();
}

function getArchiveStatus_() {
  const properties = PropertiesService.getScriptProperties();
  const id = properties.getProperty(ARCHIVE_CONFIG.PROPERTY_KEY);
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
    const source = getSheet_(sourceName);
    const sourceMap = getHeaderMap_(source);
    const keyColumn = archiveKeyColumn_(category);
    if (sourceMap[keyColumn] === undefined) throw new Error("Missing archive key column: " + keyColumn);

    const archive = getArchiveDatabase_();
    archiveId = archive.getId();
    const now = new Date();
    const cutoff = archiveCutoff_(category, now);
    const lastRow = source.getLastRow();
    const lastColumn = source.getLastColumn();
    if (lastRow < 2) {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "NO_DATA", 0, 0, archiveId, "No source rows.");
      return { ok: true, category: category, copied: 0, removed: 0, message: "No eligible records." };
    }

    const headers = source.getRange(1, 1, 1, lastColumn).getValues()[0];
    const rows = source.getRange(2, 1, lastRow - 1, lastColumn).getValues();
    const eligible = [];

    rows.forEach((row, index) => {
      if (archiveRowEligible_(category, row, sourceMap, cutoff)) {
        const key = String(row[sourceMap[keyColumn]] || "").trim();
        if (!key) throw new Error("Cannot archive a row with an empty " + keyColumn + ".");
        eligible.push({ rowNumber: index + 2, key: key, values: row });
      }
    });

    if (!eligible.length) {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "NO_DATA", 0, 0, archiveId, "No records met the retention rule.");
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
      const existingHeaders = destination.getRange(1, 1, 1, destination.getLastColumn()).getDisplayValues()[0];
      if (JSON.stringify(existingHeaders) !== JSON.stringify(headers.map(String))) {
        throw new Error("Archive destination header mismatch: " + archiveSheetName);
      }
    }

    const destMap = getHeaderMap_(destination);
    const destKeyIndex = destMap[keyColumn];
    if (destKeyIndex === undefined) throw new Error("Archive destination is missing key column " + keyColumn + ".");
    const existingKeys = {};
    if (destination.getLastRow() > 1) {
      destination.getRange(2, destKeyIndex + 1, destination.getLastRow() - 1, 1)
        .getDisplayValues().forEach(row => { existingKeys[String(row[0] || "").trim()] = true; });
    }

    const toCopy = eligible.filter(item => !existingKeys[item.key]);
    if (toCopy.length) {
      const firstRow = destination.getLastRow() + 1;
      destination.getRange(firstRow, 1, toCopy.length, lastColumn)
        .setValues(toCopy.map(item => item.values));
      SpreadsheetApp.flush();
      copied = toCopy.length;
    }

    // Verify every eligible source key exists in the archive before deleting anything.
    const verifiedKeys = {};
    if (destination.getLastRow() > 1) {
      destination.getRange(2, destKeyIndex + 1, destination.getLastRow() - 1, 1)
        .getDisplayValues().forEach(row => { verifiedKeys[String(row[0] || "").trim()] = true; });
    }
    const missing = eligible.filter(item => !verifiedKeys[item.key]);
    if (missing.length) {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "VERIFICATION_FAILED", copied, 0, archiveId,
        "Missing archive keys: " + missing.slice(0, 20).map(item => item.key).join(", "));
      throw new Error("Archive verification failed. Source records were not removed.");
    }

    const archiveRecordId = "ARC-" + runId;
    appendArchiveIndex_(archiveRecordId, category, sourceName, archiveId, archiveSheetName, eligible, startedAt, actorUserId);
    // Delete bottom-up only after the archive copy and key verification succeeded.
    eligible.map(item => item.rowNumber).sort((a, b) => b - a).forEach(rowNumber => {
      source.deleteRow(rowNumber);
      removed++;
    });

    writeArchiveRunLog_(runId, category, startedAt, new Date(), "COMPLETED", copied, removed, archiveId,
      "Verified " + eligible.length + " source keys in " + archiveSheetName + ".");
    return {
      ok: true,
      category: category,
      archiveId: archiveRecordId,
      archiveSpreadsheetId: archiveId,
      archiveSheetName: archiveSheetName,
      copied: copied,
      removed: removed,
      alreadyPresent: eligible.length - copied,
      message: "Archive copy verified; eligible source rows removed."
    };
  } catch (error) {
    try {
      writeArchiveRunLog_(runId, category, startedAt, new Date(), "FAILED", copied, 0, archiveId, String(error.message || error));
    } catch (logError) {
      console.error("Could not write archive failure log: " + logError);
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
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
    // Subtract one calendar month without overflowing short months.
    const day = cutoff.getDate();
    cutoff.setDate(1);
    cutoff.setMonth(cutoff.getMonth() - 1);
    const lastDay = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate();
    cutoff.setDate(Math.min(day, lastDay));
  } else if (category === "AUDIT_LOGS") {
    cutoff.setDate(cutoff.getDate() - ARCHIVE_CONFIG.AUDIT_DAYS);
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

function appendArchiveIndex_(archiveRecordId, category, sourceName, archiveId, archiveSheetName, eligible, archivedAt, actorUserId) {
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
  const validDates = eligible.map(item => {
    const value = item.values[dateIndex];
    return value instanceof Date ? value : new Date(value);
  }).filter(date => !isNaN(date.getTime())).sort((a, b) => a - b);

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
  row[map.Notes] = "Copy verified by stable record IDs before source deletion.";
  sheet.appendRow(row);
}

function mapForSourceDate_(category) {
  return ({ ATTENDANCE: "Event_At", LEAVE: "End_Date", AUDIT_LOGS: "Timestamp" })[category];
}

function writeArchiveRunLog_(runId, jobName, startedAt, completedAt, status, copied, removed, archiveId, details) {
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

/**
 * Scheduled daily runner. It archives only rows that have passed each policy.
 * Trigger installation is intentionally a separate manual action.
 */
function runScheduledArchives() {
  const results = [];
  ["ATTENDANCE", "LEAVE", "AUDIT_LOGS"].forEach(category => {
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
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (trigger.getHandlerFunction() === handler) ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger(handler).timeBased().everyDays(1).atHour(2).create();
  return { ok: true, handler: handler, schedule: "Daily around 2:00 AM, Asia/Manila project timezone recommended." };
}
