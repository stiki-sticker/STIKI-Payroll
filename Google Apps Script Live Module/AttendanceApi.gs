/**
 * STIKI Payroll - Attendance Event API
 *
 * Attendance event service for personal clocking and approved Deli imports.
 * Personal clocking remains authenticated to the employee's own account.
 * Deli biometric imports use the separate admin/developer two-person review
 * workflow in DeliBiometricImportApi.gs; this API does not bypass that workflow.
 *
 * Events are append-only. The server supplies authoritative personal-event
 * timestamps and employee IDs; imported events retain source-row provenance.
 */

function handleAttendanceApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const role = String(user.role || "").trim().toUpperCase();

  if (action === "recordAttendanceEvent") {
    // Every role may clock only against the employee linked to its own account.
    return recordAttendanceEvent_(user, body);
  }

  if (action === "getAttendanceStatus") {
    if (role === APP_CONFIG.ROLES.EMPLOYEE) {
      return getAttendanceStatus_(user.employeeId);
    }
    requireAdminOrDeveloper_(user);
    const employeeId = normalizeEmployeeId_(body.employeeId || user.employeeId);
    if (!employeeId) throw new Error("Employee ID is required.");
    return getAttendanceStatus_(employeeId);
  }

  if (action === "listAttendanceEvents") {
    if (role === APP_CONFIG.ROLES.EMPLOYEE) {
      const employeeId = normalizeEmployeeId_(user.employeeId);

      if (!employeeId) {
        throw new Error("Your account is not linked to an employee record.");
      }

      return listAttendanceEvents_(employeeId, body);
    }

    requireAdminOrDeveloper_(user);

    const employeeId = normalizeEmployeeId_(body.employeeId);
    return listAttendanceEvents_(employeeId, body);
  }

  throw new Error("Attendance action not available.");
}

/**
 * Records one authenticated employee event.
 * body: { requestId, eventType, notes? }
 */
/**
 * Records one authenticated employee event and its audit evidence atomically
 * under the script lock. A failed audit append rolls back a newly-created event.
 */
function recordAttendanceEvent_(user, body) {
  const role = String(user.role || "").trim().toUpperCase();
  const employeeId = normalizeEmployeeId_(user.employeeId);
  if (!employeeId) throw new Error("Your account is not linked to an employee record.");

  const requestId = String(body.requestId || "").trim();
  const eventType = String(body.eventType || "").trim().toUpperCase();
  const allowed = ["TIME_IN", "BREAK_START", "BREAK_END", "TIME_OUT"];
  if (!/^[A-Za-z0-9_-]{12,100}$/.test(requestId)) throw new Error("A valid unique request ID is required.");
  if (!allowed.includes(eventType)) throw new Error("Invalid attendance event type.");

  const notes = String(body.notes || "").trim();
  if (notes.length > 250) throw new Error("Attendance notes must be 250 characters or fewer.");

  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);
  requireColumns_(employeeMap, ["Employee_ID", "Status"]);

  const sheet = getSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Event_ID", "Request_ID", "Employee_ID", "Event_Type", "Event_At",
    "Work_Date", "Source", "Device_ID", "Actor_User_ID", "Notes", "Created_At"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let appendedRow = 0;
  try {
    // Recheck employee eligibility while holding the same lock as the write.
    const employeeRows = employeeSheet.getDataRange().getValues();
    const employeeMatches = employeeRows.slice(1).filter(row =>
      normalizeEmployeeId_(row[employeeMap.Employee_ID]) === employeeId
    );
    if (employeeMatches.length > 1) throw new Error("Duplicate employee records detected.");
    if (!employeeMatches.length || normalizeStatus_(employeeMatches[0][employeeMap.Status]) !== "ACTIVE") {
      throw new Error("Only active employee records can record attendance.");
    }

    const lastRow = sheet.getLastRow();
    const values = lastRow > 1
      ? sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues()
      : [];

    for (let i = 0; i < values.length; i++) {
      if (String(values[i][map.Request_ID] || "") !== requestId) continue;
      if (normalizeEmployeeId_(values[i][map.Employee_ID]) !== employeeId) {
        throw new Error("Request ID is already in use.");
      }
      const existing = attendanceEventPublic_(values[i], map);
      // Repair an audit gap left by an earlier version without duplicating
      // an audit row when the original evidence is already present.
      if (!auditLogEntryExistsLocked_("RECORD_ATTENDANCE_EVENT", "ATTENDANCE", existing.eventId)) {
        appendAuditLogLocked_(user.userId, role, "RECORD_ATTENDANCE_EVENT", "ATTENDANCE", existing.eventId, {
          employeeId: employeeId, eventType: existing.eventType,
          workDate: existing.workDate, source: "PERSONAL", repaired: true
        });
      }
      return { ok: true, duplicate: true, event: existing };
    }

    const now = new Date();
    const workDate = Utilities.formatDate(now, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
    const todays = values.filter(row =>
      normalizeEmployeeId_(row[map.Employee_ID]) === employeeId &&
      attendanceWorkDate_(row[map.Work_Date]) === workDate
    ).sort((a, b) => new Date(a[map.Event_At]).getTime() - new Date(b[map.Event_At]).getTime());

    const lastType = todays.length ? String(todays[todays.length - 1][map.Event_Type] || "").toUpperCase() : "";
    const validNext = {
      "": ["TIME_IN"], "TIME_IN": ["BREAK_START", "TIME_OUT"],
      "BREAK_START": ["BREAK_END"], "BREAK_END": ["BREAK_START", "TIME_OUT"], "TIME_OUT": []
    };
    if (!validNext[lastType] || !validNext[lastType].includes(eventType)) {
      throw new Error(lastType === "TIME_OUT"
        ? "You have already completed attendance for today."
        : "This attendance action is not valid for your current attendance status.");
    }

    const eventId = Utilities.getUuid();
    const row = new Array(sheet.getLastColumn()).fill("");
    row[map.Event_ID] = eventId;
    row[map.Request_ID] = requestId;
    row[map.Employee_ID] = employeeId;
    row[map.Event_Type] = eventType;
    row[map.Event_At] = now;
    row[map.Work_Date] = workDate;
    row[map.Source] = "PERSONAL";
    row[map.Device_ID] = "";
    row[map.Actor_User_ID] = user.userId;
    row[map.Notes] = notes;
    row[map.Created_At] = now;
    appendedRow = sheet.getLastRow() + 1;
    sheet.appendRow(row);

    appendAuditLogLocked_(user.userId, role, "RECORD_ATTENDANCE_EVENT", "ATTENDANCE", eventId, {
      employeeId: employeeId, eventType: eventType, workDate: workDate, source: "PERSONAL"
    });

    return {
      ok: true, duplicate: false,
      event: {
        eventId: eventId, requestId: requestId, employeeId: employeeId,
        eventType: eventType,
        eventAt: Utilities.formatDate(now, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX"),
        workDate: workDate, source: "PERSONAL"
      }
    };
  } catch (error) {
    if (appendedRow && sheet.getLastRow() >= appendedRow) {
      try { sheet.deleteRow(appendedRow); }
      catch (rollbackError) {
        console.error("Attendance event rollback failed; event row " + appendedRow +
          " may remain without confirmed audit evidence: " + rollbackError.message);
        throw new Error(error.message + " Additionally, attendance rollback failed; administrator reconciliation is required.");
      }
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function getAttendanceStatus_(employeeId) {
  const id = normalizeEmployeeId_(employeeId);
  if (!id) throw new Error("Employee ID is required.");
  const sheet = getSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "Event_Type", "Event_At", "Work_Date"]);
  const today = Utilities.formatDate(new Date(), APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
  const values = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];
  const events = values.filter(row =>
    normalizeEmployeeId_(row[map.Employee_ID]) === id &&
    attendanceWorkDate_(row[map.Work_Date]) === today
  ).sort((a, b) => new Date(a[map.Event_At]).getTime() - new Date(b[map.Event_At]).getTime());

  const last = events.length ? events[events.length - 1] : null;
  return {
    ok: true,
    employeeId: id,
    workDate: today,
    status: last ? String(last[map.Event_Type] || "").toUpperCase() : "NOT_STARTED",
    events: events.map(row => attendanceEventPublic_(row, map))
  };
}

function listAttendanceEvents_(employeeId, body) {
  const id = normalizeEmployeeId_(employeeId);
  const from = attendanceParseDate_(body.fromDate, "fromDate");
  const to = attendanceParseDate_(body.toDate, "toDate");
  if (from && to && from > to) throw new Error("fromDate must not be later than toDate.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Event_ID", "Request_ID", "Employee_ID", "Event_Type", "Event_At", "Work_Date", "Source"]);
  const values = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];

  let events = values.filter(row => {
    if (id && normalizeEmployeeId_(row[map.Employee_ID]) !== id) return false;
    const day = attendanceWorkDate_(row[map.Work_Date]);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }).map(row => attendanceEventPublic_(row, map));

  events.sort((a, b) => String(b.eventAt).localeCompare(String(a.eventAt)));
  const total = events.length;
  events = events.slice(0, 500);
  return { ok: true, events: events, total: total, truncated: total > events.length };
}

function attendanceEventPublic_(row, map) {
  const at = row[map.Event_At] instanceof Date
    ? Utilities.formatDate(
        row[map.Event_At],
        APP_CONFIG.TIME_ZONE,
        "yyyy-MM-dd'T'HH:mm:ssXXX"
      )
    : String(row[map.Event_At] || "");

  return {
    eventId: String(row[map.Event_ID] || ""),
    requestId: String(row[map.Request_ID] || ""),
    employeeId: normalizeEmployeeId_(
      row[map.Employee_ID]
    ),
    eventType: String(row[map.Event_Type] || ""),
    eventAt: at,
    workDate: attendanceWorkDate_(
      row[map.Work_Date]
    ),
    source: String(row[map.Source] || ""),
    deviceId: map.Device_ID !== undefined ? String(row[map.Device_ID] || "") : "",
    actorUserId: map.Actor_User_ID !== undefined ? String(row[map.Actor_User_ID] || "") : "",
    notes: map.Notes !== undefined ? String(row[map.Notes] || "") : "",
    importBatchId: map.Import_Batch_ID !== undefined ? String(row[map.Import_Batch_ID] || "") : "",
    sourceFileName: map.Source_File_Name !== undefined ? String(row[map.Source_File_Name] || "") : "",
    sourceFileSha256: map.Source_File_SHA256 !== undefined ? String(row[map.Source_File_SHA256] || "") : "",
    sourceSheet: map.Source_Sheet !== undefined ? String(row[map.Source_Sheet] || "") : "",
    sourceRow: map.Source_Row !== undefined ? Number(row[map.Source_Row] || 0) : 0
  };
}


/**
 * Normalizes a stored work date to YYYY-MM-DD.
 */
function attendanceWorkDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
  }
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function attendanceParseDate_(value, fieldName) {
  if (value === undefined || value === null || value === "") return "";
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new Error(fieldName + " must use YYYY-MM-DD.");
  }
  const date = new Date(text + "T00:00:00Z");
  if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new Error(fieldName + " is not a valid date.");
  }
  return text;
}
