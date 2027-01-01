
/**
 * STIKI Payroll - Attendance Event API
 *
 * Initial personal-device attendance service.
 * Kiosk authentication and biometric imports are deliberately not enabled
 * until their device-specific trust and import formats are verified.
 *
 * Events are append-only. The server supplies all timestamps and employee IDs.
 */

function handleAttendanceApiAction_(action, body) {
  body = body || {};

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

    const employeeId = normalizeEmployeeId_(
      body.employeeId || user.employeeId
    );

    if (!employeeId) {
      throw new Error("Employee ID is required.");
    }

    return getAttendanceStatus_(employeeId);
  }

  if (action === "listAttendanceEvents") {
    if (role === APP_CONFIG.ROLES.EMPLOYEE) {
      const employeeId = normalizeEmployeeId_(user.employeeId);

      if (!employeeId) {
        throw new Error(
          "Your account is not linked to an employee record."
        );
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
 *
 * body: { requestId, eventType, notes? }
 */
function recordAttendanceEvent_(user, body) {
  const employeeId = normalizeEmployeeId_(user.employeeId);

  if (!employeeId) {
    throw new Error(
      "Your account is not linked to an employee record."
    );
  }

  const requestId = String(body.requestId || "").trim();
  const eventType = String(body.eventType || "")
    .trim()
    .toUpperCase();

  const allowed = [
    "TIME_IN",
    "BREAK_START",
    "BREAK_END",
    "TIME_OUT"
  ];

  if (!/^[A-Za-z0-9_-]{12,100}$/.test(requestId)) {
    throw new Error("A valid unique request ID is required.");
  }

  if (!allowed.includes(eventType)) {
    throw new Error("Invalid attendance event type.");
  }

  const notes = String(body.notes || "").trim();

  if (notes.length > 250) {
    throw new Error(
      "Attendance notes must be 250 characters or fewer."
    );
  }

  // Verify that exactly one active employee record exists.
  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);

  requireColumns_(employeeMap, [
    "Employee_ID",
    "Status"
  ]);

  const employeeRows = employeeSheet.getDataRange().getValues();

  let employeeFound = false;
  let activeEmployee = false;

  for (let i = 1; i < employeeRows.length; i++) {
    if (
      normalizeEmployeeId_(
        employeeRows[i][employeeMap.Employee_ID]
      ) !== employeeId
    ) {
      continue;
    }

    if (employeeFound) {
      throw new Error("Duplicate employee records detected.");
    }

    employeeFound = true;

    activeEmployee =
      normalizeStatus_(
        employeeRows[i][employeeMap.Status]
      ) === "ACTIVE";
  }

  if (!employeeFound || !activeEmployee) {
    throw new Error(
      "Only active employee records can record attendance."
    );
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Event_ID",
    "Request_ID",
    "Employee_ID",
    "Event_Type",
    "Event_At",
    "Work_Date",
    "Source",
    "Device_ID",
    "Actor_User_ID",
    "Notes",
    "Created_At"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  let eventResult;

  try {
    // Idempotency: retries with the same request ID return the original event.
    const lastRow = sheet.getLastRow();

    const values = lastRow > 1
      ? sheet.getRange(
          2,
          1,
          lastRow - 1,
          sheet.getLastColumn()
        ).getValues()
      : [];

    for (let i = 0; i < values.length; i++) {
      if (
        String(values[i][map.Request_ID] || "") === requestId
      ) {
        if (
          normalizeEmployeeId_(
            values[i][map.Employee_ID]
          ) !== employeeId
        ) {
          throw new Error("Request ID is already in use.");
        }

        const existingEvent = {
          eventId: String(values[i][map.Event_ID] || ""),
          employeeId: employeeId,
          eventType: String(values[i][map.Event_Type] || "").toUpperCase(),
          workDate: attendanceWorkDate_(values[i][map.Work_Date]),
          source: String(values[i][map.Source] || "")
        };
        // Repair a missing audit row on an idempotent retry. This helper
        // expects the attendance script lock to already be held.
        ensureAttendanceEventAuditUnlocked_(user, existingEvent);
        return {
          ok: true,
          duplicate: true,
          event: attendanceEventPublic_(values[i], map)
        };
      }
    }

    const now = new Date();

    const workDate = Utilities.formatDate(
      now,
      APP_CONFIG.TIME_ZONE,
      "yyyy-MM-dd"
    );

    const todays = values
      .filter(function(row) {
        return (
          normalizeEmployeeId_(row[map.Employee_ID]) === employeeId &&
          attendanceWorkDate_(row[map.Work_Date]) === workDate
        );
      })
      .sort(function(a, b) {
        return (
          new Date(a[map.Event_At]).getTime() -
          new Date(b[map.Event_At]).getTime()
        );
      });

    const lastType = todays.length
      ? String(
          todays[todays.length - 1][map.Event_Type] || ""
        ).toUpperCase()
      : "";

    const validNext = {
      "": ["TIME_IN"],
      "TIME_IN": ["BREAK_START", "TIME_OUT"],
      "BREAK_START": ["BREAK_END"],
      "BREAK_END": ["BREAK_START", "TIME_OUT"],
      "TIME_OUT": []
    };

    if (
      !validNext[lastType] ||
      !validNext[lastType].includes(eventType)
    ) {
      throw new Error(
        lastType === "TIME_OUT"
          ? "You have already completed attendance for today."
          : "This attendance action is not valid for your current attendance status."
      );
    }

    const row = new Array(sheet.getLastColumn()).fill("");
    const eventId = Utilities.getUuid();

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

    sheet.appendRow(row);

    eventResult = {
      eventId: eventId,
      requestId: requestId,
      employeeId: employeeId,
      eventType: eventType,
      eventAt: Utilities.formatDate(
        now,
        APP_CONFIG.TIME_ZONE,
        "yyyy-MM-dd'T'HH:mm:ssXXX"
      ),
      workDate: workDate,
      source: "PERSONAL"
    };

    // Commit the event audit while the same script lock is held. If this
    // append fails after the event append, a retry finds the event above and
    // repairs the missing audit entry without creating a duplicate.
    ensureAttendanceEventAuditUnlocked_(user, eventResult);

  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    duplicate: false,
    event: eventResult
  };
}


/**
 * Ensures one audit entry exists for an attendance event.
 * Caller MUST hold LockService.getScriptLock(); this function deliberately
 * does not acquire the lock again.
 */
function ensureAttendanceEventAuditUnlocked_(user, event) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Log_ID", "Timestamp", "Actor_User_ID", "Actor_Role",
    "Action", "Entity_Type", "Entity_ID", "Details"
  ]);

  const lastRow = sheet.getLastRow();
  const existing = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues()
    : [];
  for (let i = 0; i < existing.length; i++) {
    if (
      String(existing[i][map.Action] || "") === "RECORD_ATTENDANCE_EVENT" &&
      String(existing[i][map.Entity_Type] || "") === "ATTENDANCE" &&
      String(existing[i][map.Entity_ID] || "") === String(event.eventId)
    ) {
      return { ok: true, alreadyRecorded: true };
    }
  }

  const row = new Array(sheet.getLastColumn()).fill("");
  row[map.Log_ID] = Utilities.getUuid();
  row[map.Timestamp] = new Date();
  row[map.Actor_User_ID] = user.userId || "SYSTEM";
  row[map.Actor_Role] = String(user.role || "SYSTEM").trim().toUpperCase();
  row[map.Action] = "RECORD_ATTENDANCE_EVENT";
  row[map.Entity_Type] = "ATTENDANCE";
  row[map.Entity_ID] = event.eventId;
  row[map.Details] = JSON.stringify({
    employeeId: event.employeeId,
    eventType: event.eventType,
    workDate: event.workDate,
    source: event.source || "PERSONAL"
  });
  sheet.appendRow(row);
  return { ok: true, alreadyRecorded: false };
}


/**
 * Returns attendance status for one employee for the current work date.
 */
function getAttendanceStatus_(employeeId) {
  const id = normalizeEmployeeId_(employeeId);

  if (!id) {
    throw new Error("Employee ID is required.");
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Event_ID",
    "Request_ID",
    "Employee_ID",
    "Event_Type",
    "Event_At",
    "Work_Date",
    "Source"
  ]);

  const today = Utilities.formatDate(
    new Date(),
    APP_CONFIG.TIME_ZONE,
    "yyyy-MM-dd"
  );

  const values = sheet.getLastRow() > 1
    ? sheet.getRange(
        2,
        1,
        sheet.getLastRow() - 1,
        sheet.getLastColumn()
      ).getValues()
    : [];

  const events = values
    .filter(function(row) {
      return (
        normalizeEmployeeId_(row[map.Employee_ID]) === id &&
        attendanceWorkDate_(row[map.Work_Date]) === today
      );
    })
    .sort(function(a, b) {
      return (
        new Date(a[map.Event_At]).getTime() -
        new Date(b[map.Event_At]).getTime()
      );
    });

  const last = events.length
    ? events[events.length - 1]
    : null;

  return {
    ok: true,
    employeeId: id,
    workDate: today,
    status: last
      ? String(last[map.Event_Type] || "").toUpperCase()
      : "NOT_STARTED",
    events: events.map(function(row) {
      return attendanceEventPublic_(row, map);
    })
  };
}


/**
 * Lists attendance events.
 *
 * An empty employeeId is permitted only for an authorized
 * administrator or developer requesting all employees.
 */
function listAttendanceEvents_(employeeId, body) {
  body = body || {};

  const id = normalizeEmployeeId_(employeeId);

  const from = attendanceParseDate_(
    body.fromDate,
    "fromDate"
  );

  const to = attendanceParseDate_(
    body.toDate,
    "toDate"
  );

  if (from && to && from > to) {
    throw new Error(
      "fromDate must not be later than toDate."
    );
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.ATTENDANCE_EVENTS);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Event_ID",
    "Request_ID",
    "Employee_ID",
    "Event_Type",
    "Event_At",
    "Work_Date",
    "Source"
  ]);

  const values = sheet.getLastRow() > 1
    ? sheet.getRange(
        2,
        1,
        sheet.getLastRow() - 1,
        sheet.getLastColumn()
      ).getValues()
    : [];

  let events = values
    .filter(function(row) {
      if (
        id &&
        normalizeEmployeeId_(row[map.Employee_ID]) !== id
      ) {
        return false;
      }

      const day = attendanceWorkDate_(row[map.Work_Date]);

      if (from && day < from) return false;
      if (to && day > to) return false;

      return true;
    })
    .map(function(row) {
      return attendanceEventPublic_(row, map);
    });

  events.sort(function(a, b) {
    return String(b.eventAt).localeCompare(
      String(a.eventAt)
    );
  });

  const total = events.length;

  events = events.slice(0, 500);

  return {
    ok: true,
    events: events,
    total: total,
    truncated: total > events.length
  };
}


/**
 * Converts a stored attendance row into a public API object.
 */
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
    source: String(row[map.Source] || "")
  };
}


/**
 * Normalizes a stored work date to YYYY-MM-DD.
 */
function attendanceWorkDate_(value) {
  if (
    value instanceof Date &&
    !isNaN(value.getTime())
  ) {
    return Utilities.formatDate(
      value,
      APP_CONFIG.TIME_ZONE,
      "yyyy-MM-dd"
    );
  }

  const text = String(value || "").trim();

  return /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? text
    : "";
}


/**
 * Validates an API date in YYYY-MM-DD format.
 */
function attendanceParseDate_(value, fieldName) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return "";
  }

  const text = String(value).trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new Error(
      fieldName + " must use YYYY-MM-DD."
    );
  }

  const date = new Date(text + "T00:00:00Z");

  if (
    isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== text
  ) {
    throw new Error(
      fieldName + " is not a valid date."
    );
  }

  return text;
}
