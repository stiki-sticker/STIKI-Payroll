/**
 * STIKI Payroll - Business Settings API
 *
 * Effective-dated business operating hours. These settings describe when the
 * business is open; they are not individual employee shift assignments and
 * must not independently generate payroll calculations.
 */

function handleBusinessSettingsApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  if (action === "getBusinessOperatingSchedule") {
    requireAdminOrDeveloper_(user);
    return getBusinessOperatingSchedule_(user);
  }
  if (action === "saveBusinessOperatingSchedule") {
    const actor = requireAdminOrDeveloper_(user);
    return saveBusinessOperatingSchedule_(actor, body);
  }
  throw new Error("Business settings action not available.");
}

function getBusinessOperatingSchedule_(actor) {
  requireAdminOrDeveloper_(actor);
  const sheet = getSheet_(APP_CONFIG.SHEETS.SETTINGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Setting_Key", "Setting_Value", "Description"]);

  const values = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];
  const prefix = "BUSINESS_OPERATING_SCHEDULE:";
  const history = [];

  values.forEach(row => {
    const key = String(row[map.Setting_Key] || "").trim();
    if (key.indexOf(prefix) !== 0) return;
    const effectiveFrom = key.slice(prefix.length);
    let parsed;
    try { parsed = JSON.parse(String(row[map.Setting_Value] || "")); }
    catch (_) { throw new Error("A saved business operating schedule is not valid JSON: " + effectiveFrom); }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) || !parsed || !parsed.days) {
      throw new Error("A saved business operating schedule has an invalid structure: " + effectiveFrom);
    }
    history.push({
      effectiveFrom: effectiveFrom,
      days: parsed.days,
      summary: businessScheduleSummary_(parsed.days),
      description: String(row[map.Description] || "")
    });
  });

  history.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const today = Utilities.formatDate(new Date(), APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
  const current = history.find(item => item.effectiveFrom <= today) || null;

  return {
    ok: true,
    current: current,
    history: history,
    timeZone: APP_CONFIG.TIME_ZONE || "Asia/Manila"
  };
}

function saveBusinessOperatingSchedule_(actor, body) {
  requireAdminOrDeveloper_(actor);
  const effectiveFrom = attendanceParseDate_(body.effectiveFrom, "effectiveFrom");
  if (!effectiveFrom) throw new Error("An effective-from date is required.");
  const input = body.days;
  const dayNames = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A complete weekly operating schedule is required.");
  }

  const days = {};
  dayNames.forEach(day => {
    const item = input[day];
    if (!item || typeof item.open !== "boolean") throw new Error("Operating status is required for " + day + ".");
    const openTime = String(item.openTime || "").trim();
    const closeTime = String(item.closeTime || "").trim();
    if (!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(openTime) ||
        !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(closeTime)) {
      throw new Error("Valid opening and closing times are required for " + day + ".");
    }
    if (item.open && openTime >= closeTime) throw new Error("Closing time must be later than opening time for " + day + ".");
    days[day] = { open: item.open, openTime: openTime, closeTime: closeTime };
  });

  const payload = {
    effectiveFrom: effectiveFrom,
    timeZone: APP_CONFIG.TIME_ZONE || "Asia/Manila",
    days: days
  };
  const key = "BUSINESS_OPERATING_SCHEDULE:" + effectiveFrom;
  const description = "Business operating schedule effective " + effectiveFrom;
  const sheet = getSheet_(APP_CONFIG.SHEETS.SETTINGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Setting_Key", "Setting_Value", "Description"]);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let appendedRow = 0;
  let snapshot = null;
  try {
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    const matches = [];
    rows.forEach((row, index) => {
      if (String(row[map.Setting_Key] || "").trim() === key) matches.push(index + 2);
    });
    if (matches.length > 1) throw new Error("Duplicate business schedule settings exist for " + effectiveFrom + ".");
    let operation = "CREATE_BUSINESS_OPERATING_SCHEDULE";
    if (matches.length) {
      operation = "UPDATE_BUSINESS_OPERATING_SCHEDULE";
      const rowNumber = matches[0];
      snapshot = { rowNumber: rowNumber, values: sheet.getRange(rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0] };
      sheet.getRange(rowNumber, map.Setting_Value + 1).setValue(JSON.stringify(payload));
      sheet.getRange(rowNumber, map.Description + 1).setValue(description);
    } else {
      const row = new Array(sheet.getLastColumn()).fill("");
      row[map.Setting_Key] = key;
      row[map.Setting_Value] = JSON.stringify(payload);
      row[map.Description] = description;
      appendedRow = sheet.getLastRow() + 1;
      sheet.appendRow(row);
    }
    appendAuditLogLocked_(actor.userId, actor.role, operation, "BUSINESS_SETTINGS", key, {
      effectiveFrom: effectiveFrom, days: days, summary: businessScheduleSummary_(days)
    });
    return { ok: true, effectiveFrom: effectiveFrom, message: "Business operating schedule saved." };
  } catch (error) {
    if (snapshot) {
      try { sheet.getRange(snapshot.rowNumber, 1, 1, snapshot.values.length).setValues([snapshot.values]); }
      catch (rollbackError) { console.error("Business schedule rollback failed: " + rollbackError.message); }
    }
    if (appendedRow && sheet.getLastRow() >= appendedRow) {
      try { sheet.deleteRow(appendedRow); }
      catch (rollbackError) { console.error("Business schedule append rollback failed: " + rollbackError.message); }
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function businessScheduleSummary_(days) {
  const labels = [
    ["monday", "Mon"], ["tuesday", "Tue"], ["wednesday", "Wed"],
    ["thursday", "Thu"], ["friday", "Fri"], ["saturday", "Sat"], ["sunday", "Sun"]
  ];
  const openDays = labels.filter(entry => days[entry[0]] && days[entry[0]].open)
    .map(entry => entry[1]);
  if (!openDays.length) return "Closed all week";
  const times = openDays.map(day => {
    const key = labels.find(entry => entry[1] === day)[0];
    return days[key].openTime + "–" + days[key].closeTime;
  });
  const uniqueTimes = Array.from(new Set(times));
  return openDays.join(", ") + " · " + uniqueTimes.join(", ");
}
