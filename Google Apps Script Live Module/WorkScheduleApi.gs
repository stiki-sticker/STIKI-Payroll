/**
 * STIKI Payroll - Daily Work Schedule API
 *
 * Each employee receives one explicit schedule row per work date.
 * This supports fixed, rotating, split-pattern and changing schedules
 * without assuming a universal weekly pattern.
 *
 * Schedule rows are retained as dated records so later changes do not
 * rewrite historical attendance expectations.
 */

function handleWorkScheduleApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const role = String(user.role || "").trim().toUpperCase();

  if (action === "listWorkSchedules") {
    if (role === APP_CONFIG.ROLES.EMPLOYEE) {
      return listWorkSchedules_(user.employeeId, body.fromDate, body.toDate);
    }
    requireAdminOrDeveloper_(user);
    return listWorkSchedules_(body.employeeId || "", body.fromDate, body.toDate);
  }

  const actor = requireAdminOrDeveloper_(user);
  if (action === "saveWorkSchedule") {
    const result = saveWorkScheduleEntries_(actor, [body.entry || {}]);
    return { ok: true, saved: result.saved, message: "Schedule saved successfully." };
  }
  if (action === "bulkSaveWorkSchedule") {
    if (!Array.isArray(body.entries) || !body.entries.length || body.entries.length > 100) {
      throw new Error("Submit between 1 and 100 schedule entries.");
    }
    const result = saveWorkScheduleEntries_(actor, body.entries);
    return { ok: true, saved: result.saved, message: result.saved + " schedule entries saved." };
  }
  throw new Error("Work schedule action not available.");
}

function listWorkSchedules_(employeeId, fromValue, toValue) {
  const employee = normalizeEmployeeId_(employeeId);
  const from = attendanceParseDate_(fromValue, "fromDate");
  const to = attendanceParseDate_(toValue, "toDate");
  if (from && to && from > to) throw new Error("fromDate must not be later than toDate.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.WORK_SCHEDULES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Schedule_ID", "Employee_ID", "Work_Date", "Day_Type", "Shift_ID",
    "Status", "Notes", "Created_At", "Created_By", "Updated_At", "Updated_By"
  ]);
  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];

  const shifts = {};
  listShifts_().shifts.forEach(shift => { shifts[shift.shiftId] = shift; });

  const entries = rows.filter(row => {
    if (employee && normalizeEmployeeId_(row[map.Employee_ID]) !== employee) return false;
    const day = attendanceWorkDate_(row[map.Work_Date]);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }).map(row => {
    const shiftId = String(row[map.Shift_ID] || "");
    return {
      scheduleId: String(row[map.Schedule_ID] || ""),
      employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
      workDate: attendanceWorkDate_(row[map.Work_Date]),
      dayType: String(row[map.Day_Type] || "").toUpperCase(),
      shiftId: shiftId,
      shift: shifts[shiftId] || null,
      status: String(row[map.Status] || "").toUpperCase(),
      notes: String(row[map.Notes] || "")
    };
  });

  entries.sort((a, b) => a.workDate.localeCompare(b.workDate) || a.employeeId.localeCompare(b.employeeId));
  return { ok: true, schedules: entries };
}

function saveWorkScheduleEntries_(actor, entries) {
  const normalized = entries.map((entry, index) => {
    const employeeId = normalizeEmployeeId_(entry.employeeId);
    const workDate = attendanceParseDate_(entry.workDate, "entries[" + index + "].workDate");
    const dayType = String(entry.dayType || "WORK").trim().toUpperCase();
    const shiftId = String(entry.shiftId || "").trim();
    const notes = String(entry.notes || "").trim();

    if (!employeeId || !workDate) throw new Error("Every schedule entry requires an employee and work date.");
    if (!["WORK", "REST", "OFF"].includes(dayType)) throw new Error("Day type must be WORK, REST or OFF.");
    if (dayType === "WORK" && !shiftId) throw new Error("A shift is required for a working day.");
    if (dayType !== "WORK" && shiftId) throw new Error("Rest and off days cannot have a shift.");
    if (notes.length > 250) throw new Error("Schedule notes must be 250 characters or fewer.");
    return { employeeId, workDate, dayType, shiftId, notes };
  });

  const unique = {};
  normalized.forEach(item => {
    const key = item.employeeId + "|" + item.workDate;
    if (unique[key]) throw new Error("Duplicate schedule entry for " + item.employeeId + " on " + item.workDate + ".");
    unique[key] = true;
  });

  const sheet = getSheet_(APP_CONFIG.SHEETS.WORK_SCHEDULES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Schedule_ID", "Employee_ID", "Work_Date", "Day_Type", "Shift_ID",
    "Status", "Notes", "Created_At", "Created_By", "Updated_At", "Updated_By"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let saved = 0;
  try {
    // Recheck employee and shift eligibility while holding the write lock.
    validateScheduleEmployees_(normalized);
    validateScheduleShifts_(normalized);

    const lastRow = sheet.getLastRow();
    const rows = lastRow > 1
      ? sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues()
      : [];
    const rowByKey = {};

    rows.forEach((row, index) => {
      const key = normalizeEmployeeId_(row[map.Employee_ID]) + "|" + attendanceWorkDate_(row[map.Work_Date]);
      if (rowByKey[key] !== undefined) throw new Error("Duplicate existing schedule rows detected for " + key + ".");
      rowByKey[key] = index + 2;
    });

    const now = new Date();
    normalized.forEach(item => {
      const key = item.employeeId + "|" + item.workDate;
      let rowNumber = rowByKey[key];
      let row;
      if (rowNumber) {
        row = sheet.getRange(rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0];
      } else {
        rowNumber = sheet.getLastRow() + 1;
        row = new Array(sheet.getLastColumn()).fill("");
        row[map.Schedule_ID] = "SCH-" + Utilities.getUuid().slice(0, 8).toUpperCase();
        row[map.Created_At] = now;
        row[map.Created_By] = actor.userId;
      }
      row[map.Employee_ID] = item.employeeId;
      row[map.Work_Date] = item.workDate;
      row[map.Day_Type] = item.dayType;
      row[map.Shift_ID] = item.shiftId;
      row[map.Status] = "ACTIVE";
      row[map.Notes] = item.notes;
      row[map.Updated_At] = now;
      row[map.Updated_By] = actor.userId;
      sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
      saved++;
    });
  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(actor.userId, actor.role, "SAVE_WORK_SCHEDULE", "WORK_SCHEDULE", "BULK", {
    saved: saved,
    employeeIds: Array.from(new Set(normalized.map(item => item.employeeId))),
    fromDate: normalized.map(item => item.workDate).sort()[0],
    toDate: normalized.map(item => item.workDate).sort().slice(-1)[0]
  });

  return { saved: saved };
}

function validateScheduleEmployees_(entries) {
  const ids = Array.from(new Set(entries.map(item => item.employeeId)));
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "Status"]);
  const rows = sheet.getDataRange().getValues();
  const found = {};
  rows.slice(1).forEach(row => {
    const id = normalizeEmployeeId_(row[map.Employee_ID]);
    if (ids.includes(id)) {
      if (Object.prototype.hasOwnProperty.call(found, id)) throw new Error("Duplicate employee records detected for " + id + ".");
      found[id] = normalizeStatus_(row[map.Status]) === "ACTIVE";
    }
  });
  ids.forEach(id => {
    if (!found[id]) throw new Error("Active employee record not found: " + id + ".");
  });
}

function validateScheduleShifts_(entries) {
  const ids = Array.from(new Set(entries.filter(item => item.dayType === "WORK").map(item => item.shiftId)));
  if (!ids.length) return;
  const sheet = getSheet_(APP_CONFIG.SHEETS.SHIFTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Shift_ID", "Status"]);
  const rows = sheet.getDataRange().getValues();
  const found = {};
  rows.slice(1).forEach(row => {
    const id = String(row[map.Shift_ID] || "");
    if (ids.includes(id)) {
      if (Object.prototype.hasOwnProperty.call(found, id)) throw new Error("Duplicate shift records detected for " + id + ".");
      found[id] = normalizeStatus_(row[map.Status]) === "ACTIVE";
    }
  });
  ids.forEach(id => {
    if (!found[id]) throw new Error("Active shift not found: " + id + ".");
  });
}
