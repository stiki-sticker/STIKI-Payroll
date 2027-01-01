/**
 * STIKI Payroll - Shift and Assignment API
 *
 * Admin/Developer manage shift definitions and assignments.
 * Employees may view only their own assigned shifts.
 */

function handleShiftApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const role = String(user.role || "").trim().toUpperCase();

  if (action === "listShifts") {
    if (role === APP_CONFIG.ROLES.EMPLOYEE) {
      return listEmployeeShifts_(user.employeeId);
    }
    requireAdminOrDeveloper_(user);
    return listShifts_();
  }

  if (action === "listShiftAssignments") {
    if (role === APP_CONFIG.ROLES.EMPLOYEE) {
      return listShiftAssignments_(user.employeeId);
    }
    requireAdminOrDeveloper_(user);
    return listShiftAssignments_(body.employeeId || "");
  }

  const actor = requireAdminOrDeveloper_(user);
  if (action === "saveShift") return saveShift_(actor, body.shift || {});
  if (action === "assignShift") return assignShift_(actor, body.assignment || {});
  throw new Error("Shift action not available.");
}

function listShifts_() {
  const sheet = getSheet_(APP_CONFIG.SHEETS.SHIFTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Shift_ID", "Shift_Name", "Start_Time", "End_Time", "Break_Minutes", "Grace_Minutes", "Status"]);
  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];
  const shifts = rows.map(row => shiftPublic_(row, map));
  shifts.sort((a, b) => a.shiftName.localeCompare(b.shiftName));
  return { ok: true, shifts: shifts };
}

function listEmployeeShifts_(employeeId) {
  const assignments = listShiftAssignments_(employeeId).assignments;
  const shifts = listShifts_().shifts;
  const byId = {};
  shifts.forEach(shift => { byId[shift.shiftId] = shift; });
  return {
    ok: true,
    assignments: assignments.map(item => Object.assign({}, item, { shift: byId[item.shiftId] || null }))
  };
}

function shiftPublic_(row, map) {
  return {
    shiftId: String(row[map.Shift_ID] || ""),
    shiftName: String(row[map.Shift_Name] || ""),
    startTime: String(row[map.Start_Time] || ""),
    endTime: String(row[map.End_Time] || ""),
    breakMinutes: Number(row[map.Break_Minutes] || 0),
    graceMinutes: Number(row[map.Grace_Minutes] || 0),
    status: String(row[map.Status] || "").toUpperCase()
  };
}

function saveShift_(actor, data) {
  const name = String(data.shiftName || "").trim();
  const start = String(data.startTime || "").trim();
  const end = String(data.endTime || "").trim();
  const breakMinutes = Number(data.breakMinutes || 0);
  const graceMinutes = Number(data.graceMinutes || 0);
  const status = String(data.status || "ACTIVE").trim().toUpperCase();
  const id = String(data.shiftId || "").trim();

  if (!name || name.length > 100) throw new Error("Shift name is required and must be 100 characters or fewer.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || start === end) {
    throw new Error("Enter valid start and end times. Overnight shifts must use different start and end times.");
  }
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 240) throw new Error("Break minutes must be between 0 and 240.");
  if (!Number.isInteger(graceMinutes) || graceMinutes < 0 || graceMinutes > 120) throw new Error("Grace minutes must be between 0 and 120.");
  if (!["ACTIVE", "INACTIVE"].includes(status)) throw new Error("Invalid shift status.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.SHIFTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Shift_ID", "Shift_Name", "Start_Time", "End_Time", "Break_Minutes", "Grace_Minutes", "Status", "Created_At", "Updated_At"]);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let shiftId = id;
  let rowNumber = 0;
  try {
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
      : [];
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][map.Shift_ID] || "") === id && id) {
        if (rowNumber) throw new Error("Duplicate Shift_ID detected.");
        rowNumber = i + 2;
      }
      if (String(rows[i][map.Shift_Name] || "").trim().toLowerCase() === name.toLowerCase() &&
          String(rows[i][map.Shift_ID] || "") !== id) {
        throw new Error("A shift with this name already exists.");
      }
    }
    const now = new Date();
    if (!id) {
      shiftId = "SHF-" + Utilities.getUuid().slice(0, 8).toUpperCase();
      rowNumber = sheet.getLastRow() + 1;
      const row = new Array(sheet.getLastColumn()).fill("");
      row[map.Shift_ID] = shiftId;
      row[map.Created_At] = now;
      row[map.Updated_At] = now;
      row[map.Shift_Name] = name;
      row[map.Start_Time] = start;
      row[map.End_Time] = end;
      row[map.Break_Minutes] = breakMinutes;
      row[map.Grace_Minutes] = graceMinutes;
      row[map.Status] = status;
      sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    } else {
      if (!rowNumber) throw new Error("Shift not found.");
      sheet.getRange(rowNumber, map.Shift_Name + 1).setValue(name);
      sheet.getRange(rowNumber, map.Start_Time + 1).setValue(start);
      sheet.getRange(rowNumber, map.End_Time + 1).setValue(end);
      sheet.getRange(rowNumber, map.Break_Minutes + 1).setValue(breakMinutes);
      sheet.getRange(rowNumber, map.Grace_Minutes + 1).setValue(graceMinutes);
      sheet.getRange(rowNumber, map.Status + 1).setValue(status);
      sheet.getRange(rowNumber, map.Updated_At + 1).setValue(now);
    }
  } finally {
    lock.releaseLock();
  }
  writeAuditLog_(actor.userId, actor.role, id ? "UPDATE_SHIFT" : "CREATE_SHIFT", "SHIFT", shiftId, {
    shiftName: name, startTime: start, endTime: end, status: status
  });
  return { ok: true, shiftId: shiftId, message: "Shift saved successfully." };
}

function assignShift_(actor, data) {
  const employeeId = normalizeEmployeeId_(data.employeeId);
  const shiftId = String(data.shiftId || "").trim();
  const from = attendanceParseDate_(data.effectiveFrom, "effectiveFrom");
  const to = attendanceParseDate_(data.effectiveTo, "effectiveTo");
  if (!employeeId || !shiftId || !from) throw new Error("Employee, shift and effective-from date are required.");
  if (to && to < from) throw new Error("Effective-to date cannot be earlier than effective-from date.");

  const employees = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employees);
  requireColumns_(employeeMap, ["Employee_ID", "Status"]);
  const employeeRows = employees.getDataRange().getValues();
  let foundEmployee = false;
  for (let i = 1; i < employeeRows.length; i++) {
    if (normalizeEmployeeId_(employeeRows[i][employeeMap.Employee_ID]) === employeeId) {
      if (foundEmployee) throw new Error("Duplicate employee records detected.");
      foundEmployee = normalizeStatus_(employeeRows[i][employeeMap.Status]) === "ACTIVE";
    }
  }
  if (!foundEmployee) throw new Error("Active employee record not found.");

  const shiftSheet = getSheet_(APP_CONFIG.SHEETS.SHIFTS);
  const shiftMap = getHeaderMap_(shiftSheet);
  requireColumns_(shiftMap, ["Shift_ID", "Status"]);
  const shiftRows = shiftSheet.getDataRange().getValues();
  let activeShift = false;
  for (let i = 1; i < shiftRows.length; i++) {
    if (String(shiftRows[i][shiftMap.Shift_ID] || "") === shiftId) {
      activeShift = normalizeStatus_(shiftRows[i][shiftMap.Status]) === "ACTIVE";
    }
  }
  if (!activeShift) throw new Error("Active shift not found.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.SHIFT_ASSIGNMENTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Assignment_ID", "Employee_ID", "Shift_ID", "Effective_From", "Effective_To", "Status", "Created_At", "Created_By"]);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let assignmentId;
  try {
    // Re-read eligibility under the assignment write lock so an employee
    // deactivation or shift deactivation cannot race this assignment.
    const lockedEmployeeRows = employees.getDataRange().getValues();
    let employeeMatches = 0;
    let activeEmployee = false;
    for (let i = 1; i < lockedEmployeeRows.length; i++) {
      if (normalizeEmployeeId_(lockedEmployeeRows[i][employeeMap.Employee_ID]) === employeeId) {
        employeeMatches++;
        activeEmployee = normalizeStatus_(lockedEmployeeRows[i][employeeMap.Status]) === "ACTIVE";
      }
    }
    if (employeeMatches > 1) throw new Error("Duplicate employee records detected.");
    if (employeeMatches !== 1 || !activeEmployee) throw new Error("Active employee record not found.");

    const lockedShiftRows = shiftSheet.getDataRange().getValues();
    let shiftMatches = 0;
    let activeShiftUnderLock = false;
    for (let i = 1; i < lockedShiftRows.length; i++) {
      if (String(lockedShiftRows[i][shiftMap.Shift_ID] || "") === shiftId) {
        shiftMatches++;
        activeShiftUnderLock = normalizeStatus_(lockedShiftRows[i][shiftMap.Status]) === "ACTIVE";
      }
    }
    if (shiftMatches > 1) throw new Error("Duplicate shift records detected.");
    if (shiftMatches !== 1 || !activeShiftUnderLock) throw new Error("Active shift not found.");

    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
      : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (normalizeEmployeeId_(row[map.Employee_ID]) !== employeeId ||
          normalizeStatus_(row[map.Status]) !== "ACTIVE") continue;
      const existingFrom = attendanceWorkDate_(row[map.Effective_From]);
      const existingTo = attendanceWorkDate_(row[map.Effective_To]) || "9999-12-31";
      const newTo = to || "9999-12-31";
      if (existingFrom && from <= existingTo && existingTo >= from && existingFrom <= newTo) {
        throw new Error("This employee already has an overlapping active shift assignment.");
      }
    }
    assignmentId = "ASN-" + Utilities.getUuid().slice(0, 8).toUpperCase();
    const row = new Array(sheet.getLastColumn()).fill("");
    row[map.Assignment_ID] = assignmentId;
    row[map.Employee_ID] = employeeId;
    row[map.Shift_ID] = shiftId;
    row[map.Effective_From] = from;
    row[map.Effective_To] = to;
    row[map.Status] = "ACTIVE";
    row[map.Created_At] = new Date();
    row[map.Created_By] = actor.userId;
    sheet.appendRow(row);
  } finally {
    lock.releaseLock();
  }
  writeAuditLog_(actor.userId, actor.role, "ASSIGN_SHIFT", "SHIFT_ASSIGNMENT", assignmentId, {
    employeeId: employeeId, shiftId: shiftId, effectiveFrom: from, effectiveTo: to
  });
  return { ok: true, assignmentId: assignmentId, message: "Shift assigned successfully." };
}

function listShiftAssignments_(employeeId) {
  const target = normalizeEmployeeId_(employeeId);
  const sheet = getSheet_(APP_CONFIG.SHEETS.SHIFT_ASSIGNMENTS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Assignment_ID", "Employee_ID", "Shift_ID", "Effective_From", "Effective_To", "Status"]);
  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];
  const assignments = rows.filter(row => !target || normalizeEmployeeId_(row[map.Employee_ID]) === target)
    .map(row => ({
      assignmentId: String(row[map.Assignment_ID] || ""),
      employeeId: normalizeEmployeeId_(row[map.Employee_ID]),
      shiftId: String(row[map.Shift_ID] || ""),
      effectiveFrom: attendanceWorkDate_(row[map.Effective_From]),
      effectiveTo: attendanceWorkDate_(row[map.Effective_To]),
      status: String(row[map.Status] || "").toUpperCase()
    }));
  assignments.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return { ok: true, assignments: assignments };
}
