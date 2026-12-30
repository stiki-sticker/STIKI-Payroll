/**
 * STIKI Payroll - Holiday Settings API
 * Admin-managed holiday reference records. No attendance or payroll writes.
 */
function handleHolidaySettingsApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  requireAdminOrDeveloper_(user);
  if (action === "listHolidays") return listHolidays_(user);
  if (action === "saveHoliday") return saveHoliday_(user, body);
  if (action === "deactivateHoliday") return deactivateHoliday_(user, body);
  if (action === "seedPhilippineHolidayCalendar") return seedPhilippineHolidayCalendar_(user);
  throw new Error("Holiday settings action not available.");
}
function holidaySheet_() {
  const sheet=getSheet_(APP_CONFIG.SHEETS.HOLIDAYS);
  const map=getHeaderMap_(sheet);
  requireColumns_(map,["Holiday_ID","Holiday_Date","Holiday_Name","Holiday_Type","Region","Status"]);
  return {sheet,map};
}
function listHolidays_(actor) {
  requireAdminOrDeveloper_(actor);
  const {sheet,map}=holidaySheet_(), rows=sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,sheet.getLastColumn()).getValues():[];
  const holidays=rows.map(row=>({holidayId:String(row[map.Holiday_ID]||""),holidayDate:holidayDateString_(row[map.Holiday_Date]),holidayName:String(row[map.Holiday_Name]||""),holidayType:String(row[map.Holiday_Type]||"").toUpperCase(),region:String(row[map.Region]||"PH"),status:String(row[map.Status]||"ACTIVE").toUpperCase()})).filter(h=>h.holidayId).sort((a,b)=>a.holidayDate.localeCompare(b.holidayDate));
  return {ok:true,holidays:holidays};
}
function holidayDateString_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return Utilities.formatDate(value,APP_CONFIG.TIME_ZONE,"yyyy-MM-dd");
  const text=String(value||"").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return text;
}
function saveHoliday_(actor, body) {
  const date = attendanceParseDate_(body.holidayDate, "holidayDate");
  const name = String(body.holidayName || "").trim();
  const type = String(body.holidayType || "").trim().toUpperCase();
  const region = String(body.region || "PH").trim().toUpperCase();
  const id = String(body.holidayId || "").trim();
  if (!date) throw new Error("A valid holiday date is required.");
  if (!name || name.length > 120) throw new Error("Holiday name is required (maximum 120 characters).");
  if (!["REGULAR", "SPECIAL"].includes(type)) throw new Error("Holiday type must be Regular or Special.");
  if (!region || region.length > 40) throw new Error("A valid region is required.");

  const { sheet, map } = holidaySheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let appendedRow = 0;
  let snapshot = null;
  try {
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    const matches = [];
    rows.forEach((row, index) => {
      if (id && String(row[map.Holiday_ID] || "").trim() === id) matches.push({ row: row, rowNumber: index + 2 });
      if (String(row[map.Holiday_ID] || "").trim() !== id &&
          holidayDateString_(row[map.Holiday_Date]) === date &&
          String(row[map.Region] || "PH").trim().toUpperCase() === region &&
          String(row[map.Status] || "ACTIVE").trim().toUpperCase() === "ACTIVE") {
        throw new Error("An active holiday already exists for this date and region.");
      }
    });
    if (id && matches.length !== 1) {
      throw new Error(matches.length ? "Duplicate holiday IDs detected." : "Holiday record was not found.");
    }
    const holidayId = id || Utilities.getUuid();
    const values = {
      Holiday_ID: holidayId, Holiday_Date: date, Holiday_Name: name,
      Holiday_Type: type, Region: region, Status: "ACTIVE"
    };
    const action = id ? "UPDATE_HOLIDAY" : "CREATE_HOLIDAY";
    if (id) {
      const rowNumber = matches[0].rowNumber;
      snapshot = { rowNumber: rowNumber, values: sheet.getRange(rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0] };
      Object.keys(values).forEach(key => sheet.getRange(rowNumber, map[key] + 1).setValue(values[key]));
    } else {
      const row = new Array(sheet.getLastColumn()).fill("");
      Object.keys(values).forEach(key => row[map[key]] = values[key]);
      appendedRow = sheet.getLastRow() + 1;
      sheet.appendRow(row);
    }
    appendAuditLogLocked_(actor.userId, actor.role, action, "HOLIDAY", holidayId, values);
    return { ok: true, holidayId: holidayId, message: "Holiday saved." };
  } catch (error) {
    if (snapshot) {
      try { sheet.getRange(snapshot.rowNumber, 1, 1, snapshot.values.length).setValues([snapshot.values]); }
      catch (rollbackError) { console.error("Holiday update rollback failed: " + rollbackError.message); }
    }
    if (appendedRow && sheet.getLastRow() >= appendedRow) {
      try { sheet.deleteRow(appendedRow); }
      catch (rollbackError) { console.error("Holiday create rollback failed: " + rollbackError.message); }
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function deactivateHoliday_(actor, body) {
  const id = String(body.holidayId || "").trim();
  if (!id) throw new Error("Holiday ID is required.");
  const { sheet, map } = holidaySheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let snapshot = null;
  try {
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    const matches = [];
    rows.forEach((row, index) => {
      if (String(row[map.Holiday_ID] || "").trim() === id) matches.push({ row: row, rowNumber: index + 2 });
    });
    if (matches.length !== 1) throw new Error(matches.length ? "Duplicate holiday IDs detected." : "Holiday record was not found.");
    const match = matches[0];
    if (String(match.row[map.Status] || "ACTIVE").toUpperCase() !== "ACTIVE") {
      throw new Error("Only an active holiday can be deactivated.");
    }
    snapshot = { rowNumber: match.rowNumber, values: sheet.getRange(match.rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0] };
    sheet.getRange(match.rowNumber, map.Status + 1).setValue("INACTIVE");
    appendAuditLogLocked_(actor.userId, actor.role, "DEACTIVATE_HOLIDAY", "HOLIDAY", id, { status: "INACTIVE" });
    return { ok: true, holidayId: id, status: "INACTIVE" };
  } catch (error) {
    if (snapshot) {
      try { sheet.getRange(snapshot.rowNumber, 1, 1, snapshot.values.length).setValues([snapshot.values]); }
      catch (rollbackError) { console.error("Holiday deactivation rollback failed: " + rollbackError.message); }
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}
function seedPhilippineHolidayCalendar_(actor) {
  // Explicit admin action; serialized and idempotent by active PH holiday date.
  const entries = [
    ["2026-11-01","All Saints Day","SPECIAL"],["2026-11-02","All Souls Day","SPECIAL"],
    ["2026-11-30","Bonifacio Day","REGULAR"],["2026-12-08","Immaculate Conception","SPECIAL"],
    ["2026-12-24","Christmas Eve","SPECIAL"],["2026-12-25","Christmas Day","REGULAR"],
    ["2026-12-30","Rizal Day","REGULAR"],["2026-12-31","Last Day of the Year","SPECIAL"],
    ["2027-01-01","New Year's Day","REGULAR"],["2027-02-06","Chinese New Year","SPECIAL"],
    ["2027-03-25","Maundy Thursday","REGULAR"],["2027-03-26","Good Friday","REGULAR"],
    ["2027-03-27","Black Saturday","SPECIAL"],["2027-04-09","Araw ng Kagitingan","REGULAR"],
    ["2027-05-01","Labor Day","REGULAR"],["2027-06-12","Independence Day","REGULAR"],
    ["2027-08-21","Ninoy Aquino Day","SPECIAL"],["2027-08-30","National Heroes Day","REGULAR"],
    ["2027-11-01","All Saints Day","SPECIAL"],["2027-11-02","All Souls Day","SPECIAL"],
    ["2027-11-30","Bonifacio Day","REGULAR"],["2027-12-08","Immaculate Conception","SPECIAL"],
    ["2027-12-24","Christmas Eve","SPECIAL"],["2027-12-25","Christmas Day","REGULAR"],
    ["2027-12-30","Rizal Day","REGULAR"],["2027-12-31","Last Day of the Year","SPECIAL"]
  ];
  const { sheet, map } = holidaySheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  const appendedRows = [];
  try {
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    const activeKeys = {};
    rows.forEach(row => {
      if (String(row[map.Status] || "ACTIVE").toUpperCase() !== "ACTIVE") return;
      activeKeys[holidayDateString_(row[map.Holiday_Date]) + "|" +
        String(row[map.Region] || "PH").trim().toUpperCase()] = true;
    });
    let inserted = 0;
    let existing = 0;
    entries.forEach(entry => {
      const key = entry[0] + "|PH";
      if (activeKeys[key]) { existing++; return; }
      const row = new Array(sheet.getLastColumn()).fill("");
      row[map.Holiday_ID] = Utilities.getUuid();
      row[map.Holiday_Date] = entry[0];
      row[map.Holiday_Name] = entry[1];
      row[map.Holiday_Type] = entry[2];
      row[map.Region] = "PH";
      row[map.Status] = "ACTIVE";
      const rowNumber = sheet.getLastRow() + 1;
      sheet.appendRow(row);
      appendedRows.push(rowNumber);
      activeKeys[key] = true;
      inserted++;
    });
    appendAuditLogLocked_(actor.userId, actor.role,
      "SEED_PHILIPPINE_HOLIDAY_CALENDAR", "HOLIDAY_CALENDAR", "PH-2026-2027",
      { inserted: inserted, existing: existing });
    return { ok: true, inserted: inserted, existing: existing };
  } catch (error) {
    appendedRows.sort((a, b) => b - a).forEach(rowNumber => {
      try { if (sheet.getLastRow() >= rowNumber) sheet.deleteRow(rowNumber); }
      catch (rollbackError) { console.error("Holiday seed rollback failed at row " + rowNumber + ": " + rollbackError.message); }
    });
    throw error;
  } finally {
    lock.releaseLock();
  }
}
