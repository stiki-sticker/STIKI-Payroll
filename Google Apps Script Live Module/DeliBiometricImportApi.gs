/**
 * STIKI Payroll — Deli Biometric Attendance Import API
 *
 * Server-authoritative two-person workflow:
 *   submit preview -> independent admin/developer approval -> commit.
 *
 * This module never writes legacy Attendance or payroll totals. Imported
 * punches are appended to Attendance_Events with source and batch evidence.
 *
 * Run ensureDeliBiometricImportSchema() manually after backing up the target
 * spreadsheet. It only creates the two import-ledger sheets and appends the
 * required evidence columns to Attendance_Events; it does not run setupDatabase.
 */

const DELI_IMPORT_BATCH_HEADERS_ = [
  "Batch_ID", "Source_System", "Device_ID", "Period_Start", "Period_End",
  "Status", "Preview_Fingerprint", "Source_Files_JSON", "Submitted_By",
  "Submitted_At", "Approved_By", "Approved_At", "Rejected_By", "Rejected_At",
  "Rejection_Reason", "Committed_By", "Committed_At", "Event_Count",
  "Duplicate_Count", "Failure_Details_JSON"
];

const DELI_IMPORT_ROW_HEADERS_ = [
  "Import_Row_ID", "Batch_ID", "Sequence", "Employee_ID",
  "Biometric_User_ID", "Work_Date", "Event_Type", "Event_At",
  "Request_ID", "Source_File_Name", "Source_File_SHA256", "Source_Sheet",
  "Source_Row", "Source_Evidence_JSON", "Status", "Event_ID", "Result_Note"
];

const DELI_IMPORT_EVENT_EXTRA_HEADERS_ = [
  "Import_Batch_ID", "Source_File_Name", "Source_File_SHA256",
  "Source_Sheet", "Source_Row", "Source_Evidence_JSON"
];

const DELI_IMPORT_MAX_EVENTS_ = 500;
const DELI_IMPORT_MAX_SOURCE_FILES_ = 3;
const DELI_IMPORT_MAX_EVIDENCE_CHARS_ = 8000;
const DELI_IMPORT_EXPECTED_DATABASE_SPREADSHEET_ID_ = "1GdNZiY_Zvms46CDBejUFyhEkEKJD_oYsCZGZzlxWrc4";

function handleDeliBiometricImportApiAction_(action, body) {
  const authenticated = requireAuthenticatedUser_(body.sessionToken);
  const actor = requireAdminOrDeveloper_(authenticated);

  if (action === "createDeliAttendanceImportBatch") {
    return createDeliAttendanceImportBatch_(actor, body);
  }
  if (action === "listDeliAttendanceImportBatches") {
    return listDeliAttendanceImportBatches_(actor, body);
  }
  if (action === "getDeliAttendanceImportBatch") {
    return getDeliAttendanceImportBatch_(actor, body);
  }
  if (action === "approveDeliAttendanceImportBatch") {
    return approveDeliAttendanceImportBatch_(actor, body);
  }
  if (action === "rejectDeliAttendanceImportBatch") {
    return rejectDeliAttendanceImportBatch_(actor, body);
  }
  if (action === "commitDeliAttendanceImportBatch") {
    return commitDeliAttendanceImportBatch_(actor, body);
  }

  throw new Error("Deli attendance import action not available.");
}

/**
 * Read-only preflight for the Deli import schema. Does not create or modify sheets.
 */
function checkDeliBiometricImportSchema() {
  const ss = getDatabase_();
  const checks = [];
  const eventSheet = ss.getSheetByName(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  checks.push(deliImportSchemaCheck_(eventSheet, APP_CONFIG.SHEETS.ATTENDANCE_EVENTS, [
    "Event_ID", "Request_ID", "Employee_ID", "Event_Type", "Event_At",
    "Work_Date", "Source", "Device_ID", "Actor_User_ID", "Notes", "Created_At"
  ].concat(DELI_IMPORT_EVENT_EXTRA_HEADERS_)));
  checks.push(deliImportSchemaCheck_(ss.getSheetByName("Attendance_Import_Batches"),
    "Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_));
  checks.push(deliImportSchemaCheck_(ss.getSheetByName("Attendance_Import_Batch_Rows"),
    "Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_));
  return {
    ok: checks.every(item => item.status === "READY"),
    checks: checks,
    message: checks.every(item => item.status === "READY")
      ? "Deli import schema is ready."
      : "Schema changes are required. Run ensureDeliBiometricImportSchema() only after taking a spreadsheet backup."
  };
}

function deliImportSchemaCheck_(sheet, name, requiredHeaders) {
  if (!sheet) return { sheet: name, status: "MISSING", missingHeaders: requiredHeaders.slice() };
  const lastColumn = sheet.getLastColumn();
  const headers = lastColumn > 0
    ? sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0].map(value => String(value || "").trim())
    : [];
  const populated = headers.filter(Boolean);
  const duplicates = populated.filter((value, index) => populated.indexOf(value) !== index);
  const missing = requiredHeaders.filter(header => !headers.includes(header));
  return {
    sheet: name,
    status: duplicates.length ? "DUPLICATE_HEADERS" : missing.length ? "INCOMPLETE" : "READY",
    missingHeaders: missing,
    duplicateHeaders: [...new Set(duplicates)],
    dataRows: Math.max(0, sheet.getLastRow() - 1)
  };
}

/**
 * Explicit, idempotent schema migration. No rows are rewritten or deleted.
 */
function ensureDeliBiometricImportSchema() {
  // This is the production migration utility. Refuse to write if the live
  // project is configured against any spreadsheet other than the approved
  // production database ID.
  const configuredId = PropertiesService.getScriptProperties()
    .getProperty("DATABASE_SPREADSHEET_ID");
  if (configuredId !== DELI_IMPORT_EXPECTED_DATABASE_SPREADSHEET_ID_) {
    throw new Error("Deli schema migration blocked: DATABASE_SPREADSHEET_ID does not match the approved production spreadsheet. No changes were made.");
  }
  const ss = SpreadsheetApp.openById(DELI_IMPORT_EXPECTED_DATABASE_SPREADSHEET_ID_);
  if (ss.getId() !== DELI_IMPORT_EXPECTED_DATABASE_SPREADSHEET_ID_) {
    throw new Error("Deli schema migration blocked: opened spreadsheet ID did not match the approved production database. No changes were made.");
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const eventSheet = ss.getSheetByName(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
    if (!eventSheet || eventSheet.getLastColumn() < 1) {
      throw new Error("Attendance_Events must already exist with its current header row.");
    }
    // Validate the existing core attendance schema before appending importer
    // provenance columns. Do not silently bless a malformed sheet as ready.
    const eventMap = getHeaderMap_(eventSheet);
    requireColumns_(eventMap, [
      "Event_ID", "Request_ID", "Employee_ID", "Event_Type", "Event_At",
      "Work_Date", "Source", "Device_ID", "Actor_User_ID", "Notes", "Created_At"
    ]);
    deliImportEnsureHeaders_(eventSheet, DELI_IMPORT_EVENT_EXTRA_HEADERS_);

    const batchSheet = deliImportEnsureSheet_(ss, "Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
    const rowSheet = deliImportEnsureSheet_(ss, "Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_);
    return {
      ok: true,
      message: "Deli biometric import schema is ready. Existing attendance rows were not changed.",
      sheets: [
        { name: eventSheet.getName(), addedColumns: DELI_IMPORT_EVENT_EXTRA_HEADERS_ },
        { name: batchSheet.getName(), status: "READY" },
        { name: rowSheet.getName(), status: "READY" }
      ]
    };
  } finally {
    lock.releaseLock();
  }
}

function deliImportEnsureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastColumn() < 1) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  deliImportEnsureHeaders_(sheet, headers);
  return sheet;
}

function deliImportEnsureHeaders_(sheet, requiredHeaders) {
  const lastColumn = sheet.getLastColumn();
  const existing = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(value => String(value || "").trim());
  const populated = existing.filter(Boolean);
  if (new Set(populated).size !== populated.length) {
    throw new Error("Duplicate headers detected in " + sheet.getName() + ". Resolve them before migration.");
  }
  const missing = requiredHeaders.filter(header => !existing.includes(header));
  if (missing.length) {
    sheet.getRange(1, lastColumn + 1, 1, missing.length).setValues([missing]);
  }
  return true;
}

function deliImportGetSheet_(name, headers) {
  const sheet = getSheet_(name);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, headers);
  return { sheet: sheet, map: map };
}

function createDeliAttendanceImportBatch_(actor, body) {
  const deviceId = deliImportText_(body.deviceId, "Device ID", 100);
  const periodStart = attendanceParseDate_(body.periodStart, "periodStart");
  const periodEnd = attendanceParseDate_(body.periodEnd, "periodEnd");
  if (!periodStart || !periodEnd || periodStart > periodEnd) {
    throw new Error("A valid reporting period is required.");
  }
  const sourceFiles = deliImportNormalizeSourceFiles_(body.sourceFiles);
  const inputEvents = Array.isArray(body.events) ? body.events : [];
  if (!inputEvents.length || inputEvents.length > DELI_IMPORT_MAX_EVENTS_) {
    throw new Error("The preview must contain 1–" + DELI_IMPORT_MAX_EVENTS_ + " attendance events.");
  }
  if (body.blockingIssues && body.blockingIssues.length) {
    throw new Error("Resolve all blocking preview issues before submitting this batch for review.");
  }

  const sourceByName = {};
  sourceFiles.forEach(file => { sourceByName[file.name] = file; });
  const normalized = inputEvents.map((event, index) =>
    deliImportNormalizeEvent_(event, index + 1, deviceId, periodStart, periodEnd, sourceByName)
  );

  const batchId = Utilities.getUuid();
  const sourceJson = JSON.stringify(sourceFiles);
  const previewFingerprint = deliImportFingerprint_({
    sourceSystem: "DELI_BIOMETRIC",
    deviceId: deviceId,
    periodStart: periodStart,
    periodEnd: periodEnd,
    sourceFiles: sourceFiles,
    events: normalized.map(event => ({
      employeeId: event.employeeId,
      biometricUserId: event.biometricUserId,
      workDate: event.workDate,
      eventType: event.eventType,
      eventAt: event.eventAt.toISOString(),
      requestId: event.requestId,
      sourceFileName: event.sourceFileName,
      sourceFileSha256: event.sourceFileSha256,
      sourceSheet: event.sourceSheet,
      sourceRow: event.sourceRow,
      sourceEvidence: event.sourceEvidence
    }))
  });

  const batchTarget = deliImportGetSheet_("Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
  const rowTarget = deliImportGetSheet_("Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let batchRowNumber = 0;
  let firstRowNumber = 0;
  try {
    deliImportValidateEventsAgainstCurrentData_(normalized);
    const now = new Date();
    const batchRow = new Array(batchTarget.sheet.getLastColumn()).fill("");
    batchRow[batchTarget.map.Batch_ID] = batchId;
    batchRow[batchTarget.map.Source_System] = "DELI_BIOMETRIC";
    batchRow[batchTarget.map.Device_ID] = deviceId;
    batchRow[batchTarget.map.Period_Start] = periodStart;
    batchRow[batchTarget.map.Period_End] = periodEnd;
    batchRow[batchTarget.map.Status] = "PENDING_REVIEW";
    batchRow[batchTarget.map.Preview_Fingerprint] = previewFingerprint;
    batchRow[batchTarget.map.Source_Files_JSON] = sourceJson;
    batchRow[batchTarget.map.Submitted_By] = actor.userId;
    batchRow[batchTarget.map.Submitted_At] = now;
    batchRow[batchTarget.map.Event_Count] = normalized.length;
    batchRowNumber = batchTarget.sheet.getLastRow() + 1;
    batchTarget.sheet.appendRow(batchRow);

    const rows = normalized.map((event, index) => {
      const row = new Array(rowTarget.sheet.getLastColumn()).fill("");
      row[rowTarget.map.Import_Row_ID] = Utilities.getUuid();
      row[rowTarget.map.Batch_ID] = batchId;
      row[rowTarget.map.Sequence] = index + 1;
      row[rowTarget.map.Employee_ID] = event.employeeId;
      row[rowTarget.map.Biometric_User_ID] = event.biometricUserId;
      row[rowTarget.map.Work_Date] = event.workDate;
      row[rowTarget.map.Event_Type] = event.eventType;
      row[rowTarget.map.Event_At] = event.eventAt;
      row[rowTarget.map.Request_ID] = event.requestId;
      row[rowTarget.map.Source_File_Name] = event.sourceFileName;
      row[rowTarget.map.Source_File_SHA256] = event.sourceFileSha256;
      row[rowTarget.map.Source_Sheet] = event.sourceSheet;
      row[rowTarget.map.Source_Row] = event.sourceRow;
      row[rowTarget.map.Source_Evidence_JSON] = JSON.stringify(event.sourceEvidence);
      row[rowTarget.map.Status] = "PENDING_REVIEW";
      return row;
    });
    firstRowNumber = rowTarget.sheet.getLastRow() + 1;
    rowTarget.sheet.getRange(firstRowNumber, 1, rows.length, rows[0].length).setValues(rows);

    appendAuditLogLocked_(actor.userId, actor.role, "SUBMIT_DELI_ATTENDANCE_IMPORT", "ATTENDANCE_IMPORT_BATCH", batchId, {
      deviceId: deviceId, periodStart: periodStart, periodEnd: periodEnd,
      eventCount: normalized.length, previewFingerprint: previewFingerprint,
      sourceFiles: sourceFiles.map(file => ({ name: file.name, sha256: file.sha256, size: file.size }))
    });
  } catch (error) {
    if (firstRowNumber && rowTarget.sheet.getLastRow() >= firstRowNumber) {
      rowTarget.sheet.deleteRows(firstRowNumber, rowTarget.sheet.getLastRow() - firstRowNumber + 1);
    }
    if (batchRowNumber && batchTarget.sheet.getLastRow() >= batchRowNumber) {
      batchTarget.sheet.deleteRow(batchRowNumber);
    }
    throw error;
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    batchId: batchId,
    status: "PENDING_REVIEW",
    previewFingerprint: previewFingerprint,
    eventCount: normalized.length,
    message: "Preview submitted. Attendance_Events has not been changed. A different authorized account must review and approve this batch."
  };
}

function deliImportNormalizeSourceFiles_(files) {
  if (!Array.isArray(files) || files.length !== DELI_IMPORT_MAX_SOURCE_FILES_) {
    throw new Error("Exactly three Deli source report files are required.");
  }
  const seen = {};
  return files.map(file => {
    const name = deliImportText_(file && file.name, "Source filename", 255);
    const sha256 = String(file && file.sha256 || "").trim().toLowerCase();
    const size = Number(file && file.size);
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Each source file must have a valid SHA-256 fingerprint.");
    if (!Number.isFinite(size) || size <= 0 || size > 15 * 1024 * 1024) {
      throw new Error("Source file size is invalid or exceeds 15 MB.");
    }
    if (!/\.(xls|xlsx)$/i.test(name)) throw new Error("Only XLS/XLSX Deli source reports are accepted.");
    const key = name.toLowerCase();
    if (seen[key]) throw new Error("Duplicate source filenames are not allowed.");
    seen[key] = true;
    return { name: name, sha256: sha256, size: Math.floor(size) };
  });
}

function deliImportNormalizeEvent_(event, sequence, deviceId, periodStart, periodEnd, sourceByName) {
  if (!event || typeof event !== "object") throw new Error("Invalid attendance event at sequence " + sequence + ".");
  const employeeId = normalizeEmployeeId_(event.employeeId);
  const biometricUserId = deliImportText_(event.biometricUserId, "Biometric user ID", 100);
  const workDate = attendanceParseDate_(event.workDate, "event workDate");
  const eventType = String(event.eventType || "").trim().toUpperCase();
  if (!employeeId || !biometricUserId) throw new Error("Employee and biometric IDs are required at sequence " + sequence + ".");
  if (workDate < periodStart || workDate > periodEnd) throw new Error("Event work date is outside the submitted reporting period.");
  if (!["TIME_IN", "BREAK_START", "BREAK_END", "TIME_OUT"].includes(eventType)) {
    throw new Error("Unsupported attendance event type at sequence " + sequence + ".");
  }
  const eventAtText = String(event.eventAt || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(eventAtText)) {
    throw new Error("Event timestamp must be ISO 8601 with an explicit timezone offset.");
  }
  const eventAt = new Date(eventAtText);
  if (isNaN(eventAt.getTime())) throw new Error("Invalid event timestamp at sequence " + sequence + ".");
  const localDate = Utilities.formatDate(eventAt, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
  if (localDate !== workDate && localDate !== deliImportAddDays_(workDate, 1)) {
    throw new Error("Event timestamp does not align with its Manila work date.");
  }
  const sourceFileName = deliImportText_(event.sourceFileName, "Source filename reference", 255);
  const sourceFile = sourceByName[sourceFileName];
  if (!sourceFile) throw new Error("Event references a source file that is not in the batch manifest.");
  const sourceSheet = deliImportText_(event.sourceSheet, "Source sheet", 150);
  const sourceRow = Number(event.sourceRow);
  if (!Number.isInteger(sourceRow) || sourceRow < 1) throw new Error("A valid source sheet row is required.");
  const sourceEvidence = event.sourceEvidence && typeof event.sourceEvidence === "object"
    ? event.sourceEvidence : {};
  const evidenceJson = JSON.stringify(sourceEvidence);
  if (evidenceJson.length > DELI_IMPORT_MAX_EVIDENCE_CHARS_) {
    throw new Error("Source row evidence is too large at sequence " + sequence + ".");
  }
  const requestId = "DELI_" + deliImportSha256_([
    deviceId.toUpperCase(), employeeId.toUpperCase(), workDate, eventType,
    eventAt.toISOString(), sourceFile.sha256, sourceSheet, sourceRow
  ].join("|")).slice(0, 56);
  return {
    deviceId: deviceId,
    employeeId: employeeId,
    biometricUserId: biometricUserId,
    workDate: workDate,
    eventType: eventType,
    eventAt: eventAt,
    requestId: requestId,
    sourceFileName: sourceFile.name,
    sourceFileSha256: sourceFile.sha256,
    sourceSheet: sourceSheet,
    sourceRow: sourceRow,
    sourceEvidence: sourceEvidence
  };
}

function deliImportValidateEventsAgainstCurrentData_(events) {
  const mappingTarget = deliImportGetSheet_(APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS, [
    "Device_ID", "Biometric_User_ID", "Employee_ID", "Effective_From", "Effective_To", "Status"
  ]);
  const employeeTarget = deliImportGetSheet_(APP_CONFIG.SHEETS.EMPLOYEES, ["Employee_ID", "Status"]);
  const mappingRows = mappingTarget.sheet.getLastRow() > 1
    ? mappingTarget.sheet.getRange(2, 1, mappingTarget.sheet.getLastRow() - 1, mappingTarget.sheet.getLastColumn()).getValues()
    : [];
  const employeeRows = employeeTarget.sheet.getLastRow() > 1
    ? employeeTarget.sheet.getRange(2, 1, employeeTarget.sheet.getLastRow() - 1, employeeTarget.sheet.getLastColumn()).getValues()
    : [];
  const employeeStatus = {};
  employeeRows.forEach(row => {
    const id = normalizeEmployeeId_(row[employeeTarget.map.Employee_ID]);
    if (!id) return;
    if (Object.prototype.hasOwnProperty.call(employeeStatus, id)) {
      employeeStatus[id] = "DUPLICATE";
    } else {
      employeeStatus[id] = normalizeStatus_(row[employeeTarget.map.Status]);
    }
  });
  const grouped = {};
  events.forEach(event => {
    const matches = mappingRows.filter(row =>
      String(row[mappingTarget.map.Device_ID] || "").trim().toUpperCase() === String(event.deviceId || "").trim().toUpperCase() &&
      String(row[mappingTarget.map.Biometric_User_ID] || "").trim().toUpperCase() === event.biometricUserId.toUpperCase() &&
      String(row[mappingTarget.map.Status] || "").trim().toUpperCase() === "ACTIVE" &&
      biometricMappingDate_(row[mappingTarget.map.Effective_From]) <= event.workDate &&
      (!biometricMappingDate_(row[mappingTarget.map.Effective_To]) ||
        biometricMappingDate_(row[mappingTarget.map.Effective_To]) >= event.workDate)
    );
    if (matches.length !== 1 || normalizeEmployeeId_(matches[0][mappingTarget.map.Employee_ID]) !== event.employeeId) {
      throw new Error("Biometric mapping is missing, ambiguous, or changed for " + event.biometricUserId + " on " + event.workDate + ".");
    }
    if (employeeStatus[event.employeeId] !== "ACTIVE") {
      throw new Error("Employee " + event.employeeId + " is missing, duplicated, or not ACTIVE.");
    }
    const localDate = Utilities.formatDate(event.eventAt, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
    if (localDate !== event.workDate &&
        (localDate !== deliImportAddDays_(event.workDate, 1) ||
         !deliImportIsOvernightShift_(event.employeeId, event.workDate))) {
      throw new Error("An after-midnight punch is not supported by the employee's assigned overnight shift: " +
        event.employeeId + " on " + event.workDate + ".");
    }
    const key = event.employeeId + "|" + event.workDate;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(event);
  });

  Object.keys(grouped).forEach(key => {
    const sequence = grouped[key].slice().sort((a, b) => a.eventAt.getTime() - b.eventAt.getTime());
    const validNext = {
      "": ["TIME_IN"],
      "TIME_IN": ["BREAK_START", "TIME_OUT"],
      "BREAK_START": ["BREAK_END"],
      "BREAK_END": ["BREAK_START", "TIME_OUT"],
      "TIME_OUT": []
    };
    let last = "";
    let previousTimestamp = null;
    sequence.forEach(event => {
      const timestamp = event.eventAt.getTime();
      if (previousTimestamp !== null && timestamp <= previousTimestamp) {
        throw new Error("Punch timestamps must be strictly increasing for " + key + ".");
      }
      if (!validNext[last] || !validNext[last].includes(event.eventType)) {
        throw new Error("Invalid Deli punch sequence for " + key + ". Review the punch order before approval.");
      }
      previousTimestamp = timestamp;
      last = event.eventType;
    });
    if (last !== "TIME_OUT") {
      throw new Error("A complete imported shift must end with TIME_OUT for " + key + ".");
    }
  });
}

function deliImportIsOvernightShift_(employeeId, workDate) {
  const scheduleTarget = deliImportGetSheet_(APP_CONFIG.SHEETS.WORK_SCHEDULES, [
    "Employee_ID", "Work_Date", "Day_Type", "Shift_ID", "Status"
  ]);
  const shiftTarget = deliImportGetSheet_(APP_CONFIG.SHEETS.SHIFTS, [
    "Shift_ID", "Start_Time", "End_Time", "Status"
  ]);
  const schedules = scheduleTarget.sheet.getLastRow() > 1
    ? scheduleTarget.sheet.getRange(2, 1, scheduleTarget.sheet.getLastRow() - 1, scheduleTarget.sheet.getLastColumn()).getValues()
    : [];
  const matches = schedules.filter(row =>
    normalizeEmployeeId_(row[scheduleTarget.map.Employee_ID]) === employeeId &&
    attendanceWorkDate_(row[scheduleTarget.map.Work_Date]) === workDate &&
    String(row[scheduleTarget.map.Day_Type] || "").toUpperCase() === "WORK" &&
    String(row[scheduleTarget.map.Status] || "").toUpperCase() === "ACTIVE"
  );
  if (matches.length !== 1) return false;
  const shiftId = String(matches[0][scheduleTarget.map.Shift_ID] || "");
  const shifts = shiftTarget.sheet.getLastRow() > 1
    ? shiftTarget.sheet.getRange(2, 1, shiftTarget.sheet.getLastRow() - 1, shiftTarget.sheet.getLastColumn()).getValues()
    : [];
  const selected = shifts.filter(row =>
    String(row[shiftTarget.map.Shift_ID] || "") === shiftId &&
    String(row[shiftTarget.map.Status] || "").toUpperCase() === "ACTIVE"
  );
  if (selected.length !== 1) return false;
  const minutes = value => {
    const text = value instanceof Date
      ? Utilities.formatDate(value, APP_CONFIG.TIME_ZONE, "HH:mm")
      : String(value || "");
    const match = text.match(/^(\d{1,2}):(\d{2})/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  };
  const start = minutes(selected[0][shiftTarget.map.Start_Time]);
  const end = minutes(selected[0][shiftTarget.map.End_Time]);
  return Number.isFinite(start) && Number.isFinite(end) && end < start;
}

function listDeliAttendanceImportBatches_(actor, body) {
  const target = deliImportGetSheet_("Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
  const limitValue = Number(body.limit);
  const limit = Number.isFinite(limitValue) && limitValue > 0 ? Math.min(Math.floor(limitValue), 200) : 100;
  const values = target.sheet.getLastRow() > 1
    ? target.sheet.getRange(2, 1, target.sheet.getLastRow() - 1, target.sheet.getLastColumn()).getValues()
    : [];
  const batches = values.map(row => deliImportBatchPublic_(row, target.map));
  batches.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  return { ok: true, batches: batches.slice(0, limit), total: batches.length };
}

function getDeliAttendanceImportBatch_(actor, body) {
  const batchId = String(body.batchId || "").trim();
  if (!batchId) throw new Error("Batch ID is required.");
  const batchTarget = deliImportGetSheet_("Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
  const rowTarget = deliImportGetSheet_("Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_);
  const batchRows = batchTarget.sheet.getLastRow() > 1
    ? batchTarget.sheet.getRange(2, 1, batchTarget.sheet.getLastRow() - 1, batchTarget.sheet.getLastColumn()).getValues()
    : [];
  const matches = batchRows.filter(row => String(row[batchTarget.map.Batch_ID] || "") === batchId);
  if (matches.length !== 1) throw new Error(matches.length ? "Duplicate import batch IDs detected." : "Import batch not found.");
  const rows = rowTarget.sheet.getLastRow() > 1
    ? rowTarget.sheet.getRange(2, 1, rowTarget.sheet.getLastRow() - 1, rowTarget.sheet.getLastColumn()).getValues()
    : [];
  const batchEvents = rows.filter(row => String(row[rowTarget.map.Batch_ID] || "") === batchId)
    .sort((a, b) => Number(a[rowTarget.map.Sequence]) - Number(b[rowTarget.map.Sequence]))
    .map(row => deliImportRowPublic_(row, rowTarget.map));
  const batch = deliImportBatchPublic_(matches[0], batchTarget.map);
  batch.events = batchEvents;
  batch.sourceFiles = deliImportJson_(batch.sourceFilesJson, []);
  return { ok: true, batch: batch };
}

function approveDeliAttendanceImportBatch_(actor, body) {
  const batchId = String(body.batchId || "").trim();
  if (!batchId) throw new Error("Batch ID is required.");
  const batchTarget = deliImportGetSheet_("Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
  const rowTarget = deliImportGetSheet_("Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let snapshot = null;
  let rowSnapshots = [];
  try {
    const found = deliImportFindBatchLocked_(batchTarget, batchId);
    const batch = found.values;
    if (String(batch[batchTarget.map.Status] || "") !== "PENDING_REVIEW") {
      throw new Error("Only a pending import batch can be approved.");
    }
    if (String(batch[batchTarget.map.Submitted_By] || "") === actor.userId) {
      throw new Error("The uploader cannot approve their own attendance import. A different admin/developer account is required.");
    }
    const currentFingerprint = deliImportRebuildFingerprintLocked_(batch, batchTarget.map, rowTarget);
    if (currentFingerprint !== String(batch[batchTarget.map.Preview_Fingerprint] || "")) {
      throw new Error("The stored preview no longer matches its fingerprint. This batch cannot be approved.");
    }
    deliImportValidateStoredBatchLocked_(batch, batchTarget.map, rowTarget);
    const storedRows = deliImportGetRowsLocked_(rowTarget, batchId);
    rowSnapshots = storedRows.map(item => ({ rowNumber: item.rowNumber, values: item.values.slice() }));
    storedRows.forEach(item => {
      item.values[rowTarget.map.Status] = "APPROVED";
      item.values[rowTarget.map.Result_Note] = "Preview approved by " + actor.userId + ".";
      rowTarget.sheet.getRange(item.rowNumber, 1, 1, item.values.length).setValues([item.values]);
    });
    snapshot = batch.slice();
    const now = new Date();
    batch[batchTarget.map.Status] = "APPROVED";
    batch[batchTarget.map.Approved_By] = actor.userId;
    batch[batchTarget.map.Approved_At] = now;
    batchTarget.sheet.getRange(found.rowNumber, 1, 1, batch.length).setValues([batch]);
    appendAuditLogLocked_(actor.userId, actor.role, "APPROVE_DELI_ATTENDANCE_IMPORT", "ATTENDANCE_IMPORT_BATCH", batchId, {
      previewFingerprint: currentFingerprint,
      eventCount: Number(batch[batchTarget.map.Event_Count] || 0),
      submittedBy: String(batch[batchTarget.map.Submitted_By] || "")
    });
  } catch (error) {
    if (snapshot) {
      const found = deliImportFindBatchLocked_(batchTarget, batchId);
      batchTarget.sheet.getRange(found.rowNumber, 1, 1, snapshot.length).setValues([snapshot]);
    }
    rowSnapshots.forEach(item => {
      try { rowTarget.sheet.getRange(item.rowNumber, 1, 1, item.values.length).setValues([item.values]); }
      catch (rollbackError) { console.error("Deli approval row rollback failed: " + rollbackError.message); }
    });
    throw error;
  } finally {
    lock.releaseLock();
  }
  return { ok: true, batchId: batchId, status: "APPROVED", message: "Batch approved. Attendance events have not yet been written." };
}

function rejectDeliAttendanceImportBatch_(actor, body) {
  const batchId = String(body.batchId || "").trim();
  const reason = deliImportText_(body.reason, "Rejection reason", 1000);
  if (!batchId) throw new Error("Batch ID is required.");
  const target = deliImportGetSheet_("Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
  const rowTarget = deliImportGetSheet_("Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let snapshot = null;
  let rowSnapshots = [];
  try {
    const found = deliImportFindBatchLocked_(target, batchId);
    const row = found.values;
    if (String(row[target.map.Status] || "") !== "PENDING_REVIEW") {
      throw new Error("Only a pending import batch can be rejected.");
    }
    if (String(row[target.map.Submitted_By] || "") === actor.userId) {
      throw new Error("The uploader cannot reject their own batch.");
    }
    const storedRows = deliImportGetRowsLocked_(rowTarget, batchId);
    rowSnapshots = storedRows.map(item => ({ rowNumber: item.rowNumber, values: item.values.slice() }));
    storedRows.forEach(item => {
      item.values[rowTarget.map.Status] = "REJECTED";
      item.values[rowTarget.map.Result_Note] = "Rejected by " + actor.userId + ": " + reason;
      rowTarget.sheet.getRange(item.rowNumber, 1, 1, item.values.length).setValues([item.values]);
    });
    snapshot = row.slice();
    row[target.map.Status] = "REJECTED";
    row[target.map.Rejected_By] = actor.userId;
    row[target.map.Rejected_At] = new Date();
    row[target.map.Rejection_Reason] = reason;
    target.sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
    appendAuditLogLocked_(actor.userId, actor.role, "REJECT_DELI_ATTENDANCE_IMPORT", "ATTENDANCE_IMPORT_BATCH", batchId, { reason: reason });
  } catch (error) {
    if (snapshot) {
      const found = deliImportFindBatchLocked_(target, batchId);
      target.sheet.getRange(found.rowNumber, 1, 1, snapshot.length).setValues([snapshot]);
    }
    rowSnapshots.forEach(item => {
      try { rowTarget.sheet.getRange(item.rowNumber, 1, 1, item.values.length).setValues([item.values]); }
      catch (rollbackError) { console.error("Deli rejection row rollback failed: " + rollbackError.message); }
    });
    throw error;
  } finally {
    lock.releaseLock();
  }
  return { ok: true, batchId: batchId, status: "REJECTED" };
}

function commitDeliAttendanceImportBatch_(actor, body) {
  const batchId = String(body.batchId || "").trim();
  if (!batchId) throw new Error("Batch ID is required.");
  const batchTarget = deliImportGetSheet_("Attendance_Import_Batches", DELI_IMPORT_BATCH_HEADERS_);
  const rowTarget = deliImportGetSheet_("Attendance_Import_Batch_Rows", DELI_IMPORT_ROW_HEADERS_);
  const eventTarget = deliImportGetSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS, [
    "Event_ID", "Request_ID", "Employee_ID", "Event_Type", "Event_At",
    "Work_Date", "Source", "Device_ID", "Actor_User_ID", "Notes", "Created_At"
  ].concat(DELI_IMPORT_EVENT_EXTRA_HEADERS_));
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  const appendedEventRows = [];
  let batchSnapshot = null;
  let rowSnapshots = [];
  try {
    const found = deliImportFindBatchLocked_(batchTarget, batchId);
    const batch = found.values;
    if (String(batch[batchTarget.map.Status] || "") !== "APPROVED") {
      throw new Error("Only an approved import batch can be committed.");
    }
    if (String(batch[batchTarget.map.Approved_By] || "") !== actor.userId) {
      throw new Error("The approving account must perform the commit. Re-authenticate with the reviewer account.");
    }
    const currentFingerprint = deliImportRebuildFingerprintLocked_(batch, batchTarget.map, rowTarget);
    if (currentFingerprint !== String(batch[batchTarget.map.Preview_Fingerprint] || "")) {
      throw new Error("The approved preview has changed. Commit is blocked.");
    }
    const stored = deliImportGetRowsLocked_(rowTarget, batchId);
    if (!stored.length) throw new Error("The approved batch contains no event rows.");
    const normalized = stored.map(item => deliImportStoredRowToEvent_(item.values, rowTarget.map));
    normalized.forEach(event => { event.deviceId = String(batch[batchTarget.map.Device_ID] || ""); });
    deliImportValidateEventsAgainstCurrentData_(normalized);

    const existing = eventTarget.sheet.getLastRow() > 1
      ? eventTarget.sheet.getRange(2, 1, eventTarget.sheet.getLastRow() - 1, eventTarget.sheet.getLastColumn()).getValues()
      : [];
    const existingRequests = {};
    const existingSemantic = {};
    existing.forEach(row => {
      const request = String(row[eventTarget.map.Request_ID] || "");
      if (request) existingRequests[request] = true;
      const key = deliImportSemanticKey_(
        normalizeEmployeeId_(row[eventTarget.map.Employee_ID]),
        String(row[eventTarget.map.Event_Type] || "").toUpperCase(),
        row[eventTarget.map.Event_At],
        String(row[eventTarget.map.Device_ID] || "")
      );
      if (key) existingSemantic[key] = true;
    });

    batchSnapshot = batch.slice();
    rowSnapshots = stored.map(item => ({ rowNumber: item.rowNumber, values: item.values.slice() }));
    let committed = 0;
    let duplicates = 0;
    const now = new Date();
    stored.forEach((item, index) => {
      const event = normalized[index];
      const semantic = deliImportSemanticKey_(event.employeeId, event.eventType, event.eventAt, String(batch[batchTarget.map.Device_ID] || ""));
      if (existingRequests[event.requestId] || existingSemantic[semantic]) {
        item.values[rowTarget.map.Status] = "DUPLICATE";
        item.values[rowTarget.map.Result_Note] = "Matching attendance event already exists; no event was appended.";
        duplicates++;
        return;
      }
      const row = new Array(eventTarget.sheet.getLastColumn()).fill("");
      const eventId = Utilities.getUuid();
      row[eventTarget.map.Event_ID] = eventId;
      row[eventTarget.map.Request_ID] = event.requestId;
      row[eventTarget.map.Employee_ID] = event.employeeId;
      row[eventTarget.map.Event_Type] = event.eventType;
      row[eventTarget.map.Event_At] = event.eventAt;
      row[eventTarget.map.Work_Date] = event.workDate;
      row[eventTarget.map.Source] = "DELI_BIOMETRIC";
      row[eventTarget.map.Device_ID] = String(batch[batchTarget.map.Device_ID] || "");
      row[eventTarget.map.Actor_User_ID] = actor.userId;
      row[eventTarget.map.Notes] = "Approved Deli biometric import batch " + batchId;
      row[eventTarget.map.Created_At] = now;
      row[eventTarget.map.Import_Batch_ID] = batchId;
      row[eventTarget.map.Source_File_Name] = event.sourceFileName;
      row[eventTarget.map.Source_File_SHA256] = event.sourceFileSha256;
      row[eventTarget.map.Source_Sheet] = event.sourceSheet;
      row[eventTarget.map.Source_Row] = event.sourceRow;
      row[eventTarget.map.Source_Evidence_JSON] = JSON.stringify(event.sourceEvidence);
      const nextRow = eventTarget.sheet.getLastRow() + 1;
      eventTarget.sheet.getRange(nextRow, 1, 1, row.length).setValues([row]);
      appendedEventRows.push(nextRow);
      item.values[rowTarget.map.Status] = "COMMITTED";
      item.values[rowTarget.map.Event_ID] = eventId;
      item.values[rowTarget.map.Result_Note] = "Attendance event appended.";
      existingRequests[event.requestId] = true;
      existingSemantic[semantic] = true;
      committed++;
    });

    stored.forEach(item => {
      rowTarget.sheet.getRange(item.rowNumber, 1, item.values.length).setValues([item.values]);
    });
    batch[batchTarget.map.Status] = "COMMITTED";
    batch[batchTarget.map.Committed_By] = actor.userId;
    batch[batchTarget.map.Committed_At] = now;
    batch[batchTarget.map.Duplicate_Count] = duplicates;
    batch[batchTarget.map.Failure_Details_JSON] = JSON.stringify({ committed: committed, duplicates: duplicates });
    batchTarget.sheet.getRange(found.rowNumber, 1, 1, batch.length).setValues([batch]);

    appendAuditLogLocked_(actor.userId, actor.role, "COMMIT_DELI_ATTENDANCE_IMPORT", "ATTENDANCE_IMPORT_BATCH", batchId, {
      previewFingerprint: currentFingerprint,
      committedEvents: committed,
      skippedDuplicates: duplicates,
      sourceSystem: "DELI_BIOMETRIC"
    });
  } catch (error) {
    const rollbackErrors = [];
    for (let i = appendedEventRows.length - 1; i >= 0; i--) {
      try { eventTarget.sheet.deleteRow(appendedEventRows[i]); }
      catch (rollbackError) {
        rollbackErrors.push("event row " + appendedEventRows[i] + ": " + rollbackError.message);
      }
    }
    rowSnapshots.forEach(snapshot => {
      try { rowTarget.sheet.getRange(snapshot.rowNumber, 1, 1, snapshot.values.length).setValues([snapshot.values]); }
      catch (rollbackError) { rollbackErrors.push("import row " + snapshot.rowNumber + ": " + rollbackError.message); }
    });
    if (batchSnapshot) {
      try {
        const found = deliImportFindBatchLocked_(batchTarget, batchId);
        batchTarget.sheet.getRange(found.rowNumber, 1, 1, batchSnapshot.length).setValues([batchSnapshot]);
      } catch (rollbackError) { rollbackErrors.push("batch status: " + rollbackError.message); }
    }
    if (rollbackErrors.length) {
      try {
        const found = deliImportFindBatchLocked_(batchTarget, batchId);
        const failed = found.values;
        failed[batchTarget.map.Status] = "RECONCILIATION_REQUIRED";
        failed[batchTarget.map.Failure_Details_JSON] = JSON.stringify({
          originalError: String(error.message || error),
          rollbackErrors: rollbackErrors,
          appendedEventRows: appendedEventRows
        });
        batchTarget.sheet.getRange(found.rowNumber, 1, 1, failed.length).setValues([failed]);
      } catch (statusError) {
        rollbackErrors.push("could not mark reconciliation status: " + statusError.message);
      }
      throw new Error("Deli import failed and rollback was incomplete. Batch " + batchId +
        " is blocked for manual administrator reconciliation. " + rollbackErrors.join(" | "));
    }
    throw error;
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    batchId: batchId,
    status: "COMMITTED",
    committedEvents: Number(batchTarget.sheet.getRange(
      deliImportFindBatchLocked_(batchTarget, batchId).rowNumber,
      batchTarget.map.Event_Count + 1
    ).getValue() || 0) - Number(batchTarget.sheet.getRange(
      deliImportFindBatchLocked_(batchTarget, batchId).rowNumber,
      batchTarget.map.Duplicate_Count + 1
    ).getValue() || 0),
    duplicateCount: Number(batchTarget.sheet.getRange(
      deliImportFindBatchLocked_(batchTarget, batchId).rowNumber,
      batchTarget.map.Duplicate_Count + 1
    ).getValue() || 0),
    message: "Approved Deli attendance events were processed. Existing duplicates were skipped."
  };
}

function deliImportFindBatchLocked_(target, batchId) {
  const rows = target.sheet.getLastRow() > 1
    ? target.sheet.getRange(2, 1, target.sheet.getLastRow() - 1, target.sheet.getLastColumn()).getValues()
    : [];
  const matches = [];
  rows.forEach((row, index) => {
    if (String(row[target.map.Batch_ID] || "") === batchId) matches.push({ values: row, rowNumber: index + 2 });
  });
  if (matches.length !== 1) throw new Error(matches.length ? "Duplicate batch IDs detected." : "Import batch not found.");
  return matches[0];
}

function deliImportGetRowsLocked_(target, batchId) {
  const rows = target.sheet.getLastRow() > 1
    ? target.sheet.getRange(2, 1, target.sheet.getLastRow() - 1, target.sheet.getLastColumn()).getValues()
    : [];
  const result = [];
  rows.forEach((row, index) => {
    if (String(row[target.map.Batch_ID] || "") === batchId) result.push({ values: row, rowNumber: index + 2 });
  });
  return result.sort((a, b) => Number(a.values[target.map.Sequence]) - Number(b.values[target.map.Sequence]));
}

function deliImportValidateStoredBatchLocked_(batch, batchMap, rowTarget) {
  const stored = deliImportGetRowsLocked_(rowTarget, String(batch[batchMap.Batch_ID] || ""));
  if (stored.length !== Number(batch[batchMap.Event_Count] || 0)) {
    throw new Error("Import batch row count does not match its submitted preview.");
  }
  const normalized = stored.map(item => deliImportStoredRowToEvent_(item.values, rowTarget.map));
  normalized.forEach(event => { event.deviceId = String(batch[batchMap.Device_ID] || ""); });
  deliImportValidateEventsAgainstCurrentData_(normalized);
}

function deliImportRebuildFingerprintLocked_(batch, batchMap, rowTarget) {
  const batchId = String(batch[batchMap.Batch_ID] || "");
  const sourceFiles = deliImportJson_(String(batch[batchMap.Source_Files_JSON] || "[]"), []);
  const stored = deliImportGetRowsLocked_(rowTarget, batchId);
  const events = stored.map(item => {
    const row = item.values, map = rowTarget.map;
    return {
      employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
      biometricUserId: String(row[map.Biometric_User_ID] || ""),
      workDate: attendanceWorkDate_(row[map.Work_Date]),
      eventType: String(row[map.Event_Type] || ""),
      eventAt: row[map.Event_At] instanceof Date ? row[map.Event_At].toISOString() : new Date(row[map.Event_At]).toISOString(),
      requestId: String(row[map.Request_ID] || ""),
      sourceFileName: String(row[map.Source_File_Name] || ""),
      sourceFileSha256: String(row[map.Source_File_SHA256] || ""),
      sourceSheet: String(row[map.Source_Sheet] || ""),
      sourceRow: Number(row[map.Source_Row]),
      sourceEvidence: deliImportJson_(String(row[map.Source_Evidence_JSON] || "{}"), {})
    };
  });
  return deliImportFingerprint_({
    sourceSystem: "DELI_BIOMETRIC",
    deviceId: String(batch[batchMap.Device_ID] || ""),
    periodStart: attendanceWorkDate_(batch[batchMap.Period_Start]),
    periodEnd: attendanceWorkDate_(batch[batchMap.Period_End]),
    sourceFiles: sourceFiles,
    events: events
  });
}

function deliImportStoredRowToEvent_(row, map) {
  const eventAt = row[map.Event_At] instanceof Date ? row[map.Event_At] : new Date(row[map.Event_At]);
  if (isNaN(eventAt.getTime())) throw new Error("A stored import event has an invalid timestamp.");
  return {
    employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
    biometricUserId: String(row[map.Biometric_User_ID] || ""),
    workDate: attendanceWorkDate_(row[map.Work_Date]),
    eventType: String(row[map.Event_Type] || "").toUpperCase(),
    eventAt: eventAt,
    requestId: String(row[map.Request_ID] || ""),
    sourceFileName: String(row[map.Source_File_Name] || ""),
    sourceFileSha256: String(row[map.Source_File_SHA256] || ""),
    sourceSheet: String(row[map.Source_Sheet] || ""),
    sourceRow: Number(row[map.Source_Row]),
    sourceEvidence: deliImportJson_(String(row[map.Source_Evidence_JSON] || "{}"), {})
  };
}

function deliImportBatchPublic_(row, map) {
  return {
    batchId: String(row[map.Batch_ID] || ""),
    sourceSystem: String(row[map.Source_System] || ""),
    deviceId: String(row[map.Device_ID] || ""),
    periodStart: attendanceWorkDate_(row[map.Period_Start]),
    periodEnd: attendanceWorkDate_(row[map.Period_End]),
    status: String(row[map.Status] || ""),
    previewFingerprint: String(row[map.Preview_Fingerprint] || ""),
    sourceFilesJson: String(row[map.Source_Files_JSON] || "[]"),
    submittedBy: String(row[map.Submitted_By] || ""),
    submittedAt: deliImportTimestamp_(row[map.Submitted_At]),
    approvedBy: String(row[map.Approved_By] || ""),
    approvedAt: deliImportTimestamp_(row[map.Approved_At]),
    rejectedBy: String(row[map.Rejected_By] || ""),
    rejectedAt: deliImportTimestamp_(row[map.Rejected_At]),
    rejectionReason: String(row[map.Rejection_Reason] || ""),
    committedBy: String(row[map.Committed_By] || ""),
    committedAt: deliImportTimestamp_(row[map.Committed_At]),
    eventCount: Number(row[map.Event_Count] || 0),
    duplicateCount: Number(row[map.Duplicate_Count] || 0),
    failureDetailsJson: String(row[map.Failure_Details_JSON] || "")
  };
}

function deliImportRowPublic_(row, map) {
  return {
    sequence: Number(row[map.Sequence] || 0),
    employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
    biometricUserId: String(row[map.Biometric_User_ID] || ""),
    workDate: attendanceWorkDate_(row[map.Work_Date]),
    eventType: String(row[map.Event_Type] || ""),
    eventAt: deliImportTimestamp_(row[map.Event_At]),
    requestId: String(row[map.Request_ID] || ""),
    sourceFileName: String(row[map.Source_File_Name] || ""),
    sourceFileSha256: String(row[map.Source_File_SHA256] || ""),
    sourceSheet: String(row[map.Source_Sheet] || ""),
    sourceRow: Number(row[map.Source_Row] || 0),
    sourceEvidence: deliImportJson_(String(row[map.Source_Evidence_JSON] || "{}"), {}),
    status: String(row[map.Status] || ""),
    eventId: String(row[map.Event_ID] || ""),
    resultNote: String(row[map.Result_Note] || "")
  };
}

function deliImportSemanticKey_(employeeId, eventType, eventAt, deviceId) {
  const date = eventAt instanceof Date ? eventAt : new Date(eventAt);
  if (!employeeId || !eventType || isNaN(date.getTime())) return "";
  return [employeeId.toUpperCase(), eventType.toUpperCase(), date.getTime(), String(deviceId || "").toUpperCase()].join("|");
}

function deliImportFingerprint_(value) {
  return deliImportSha256_(JSON.stringify(value));
}

function deliImportSha256_(value) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value),
    Utilities.Charset.UTF_8
  );
  return bytes.map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
}

function deliImportJson_(value, fallback) {
  try { return JSON.parse(value); } catch (error) { return fallback; }
}

function deliImportTimestamp_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
  }
  return String(value || "");
}

function deliImportText_(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) throw new Error(label + " is required and must be " + maxLength + " characters or fewer.");
  return text;
}

function deliImportAddDays_(dateText, days) {
  const date = new Date(dateText + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
