/**
 * STIKI Payroll - Deli attendance import exception decisions.
 *
 * Decisions are append-only review evidence. They never edit source punch
 * values, Attendance_Events, daily attendance, or payroll records.
 */

const ATTENDANCE_IMPORT_EXCEPTION_EVIDENCE_MAX_CHARS_ = 20000;

const ATTENDANCE_IMPORT_EXCEPTION_HEADERS_ = [
  "Resolution_ID", "Preview_Key", "Device_ID", "Biometric_User_ID",
  "Employee_ID", "Work_Date", "Exception_Code", "Classification",
  "Reason", "Source_Evidence_JSON", "Resolved_By", "Resolved_At"
];

function handleAttendanceImportExceptionsApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const actor = requireAdminOrDeveloper_(user);
  if (action === "listAttendanceImportExceptions") {
    return listAttendanceImportExceptions_();
  }
  if (action === "resolveAttendanceImportException") {
    return resolveAttendanceImportException_(actor, body);
  }
  throw new Error("Attendance import exception action not available.");
}

function getAttendanceImportExceptionSheet_(createIfMissing) {
  const ss = getDatabase_();
  let sheet = ss.getSheetByName("Attendance_Import_Exceptions");
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet("Attendance_Import_Exceptions");
    sheet.getRange(1, 1, 1, ATTENDANCE_IMPORT_EXCEPTION_HEADERS_.length)
      .setValues([ATTENDANCE_IMPORT_EXCEPTION_HEADERS_]);
    sheet.setFrozenRows(1);
  }
  if (!sheet) return null;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
    .map(value => String(value || "").trim());
  const missing = ATTENDANCE_IMPORT_EXCEPTION_HEADERS_.filter(header => !headers.includes(header));
  if (missing.length) throw new Error("Attendance_Import_Exceptions is missing columns: " + missing.join(", "));
  const map = {};
  headers.forEach((header, index) => { map[header] = index; });
  return { sheet: sheet, map: map };
}

function listAttendanceImportExceptions_() {
  const target = getAttendanceImportExceptionSheet_(false);
  if (!target) return { ok: true, resolutions: [] };
  const { sheet, map } = target;
  const values = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];
  const resolutions = values.map(row => ({
    resolutionId: String(row[map.Resolution_ID] || ""),
    previewKey: String(row[map.Preview_Key] || ""),
    deviceId: String(row[map.Device_ID] || ""),
    biometricUserId: String(row[map.Biometric_User_ID] || ""),
    employeeId: String(row[map.Employee_ID] || ""),
    workDate: attendanceWorkDate_(row[map.Work_Date]),
    exceptionCode: String(row[map.Exception_Code] || ""),
    classification: String(row[map.Classification] || ""),
    reason: String(row[map.Reason] || ""),
    resolvedBy: String(row[map.Resolved_By] || ""),
    resolvedAt: row[map.Resolved_At] instanceof Date
      ? Utilities.formatDate(row[map.Resolved_At], APP_CONFIG.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX")
      : String(row[map.Resolved_At] || "")
  }));
  resolutions.sort((a, b) => String(b.resolvedAt).localeCompare(String(a.resolvedAt)));
  return { ok: true, resolutions: resolutions.slice(0, 1000), total: resolutions.length };
}

function resolveAttendanceImportException_(actor, body) {
  const previewKey = String(body.previewKey || "").trim();
  const deviceId = String(body.deviceId || "").trim();
  const biometricUserId = String(body.biometricUserId || "").trim();
  const employeeId = normalizeEmployeeId_(body.employeeId);
  const workDate = attendanceParseDate_(body.workDate, "workDate");
  const exceptionCode = String(body.exceptionCode || "").trim();
  const classification = String(body.classification || "").trim().toUpperCase();
  const reason = String(body.reason || "").trim();
  const allowed = [
    "CONFIRMED_REST_DAY", "CONFIRMED_HOLIDAY", "MISSING_PUNCH",
    "EXPORT_ISSUE", "ACCEPTED_WITH_EVIDENCE", "OTHER"
  ];
  if (!previewKey || previewKey.length > 240) throw new Error("A valid preview reference is required.");
  if (!deviceId || !biometricUserId || !employeeId || !workDate) {
    throw new Error("Device, biometric ID, employee ID and work date are required.");
  }
  if (!exceptionCode || exceptionCode.length > 500) throw new Error("Exception description is required.");
  if (!allowed.includes(classification)) throw new Error("Select a supported exception classification.");
  if (!reason || reason.length > 1000) throw new Error("Enter a reason of 1–1,000 characters.");
  let evidence;
  try {
    evidence = body.sourceEvidence && typeof body.sourceEvidence === "object"
      ? JSON.stringify(body.sourceEvidence) : "{}";
  } catch (error) {
    throw new Error("Source evidence could not be serialized safely.");
  }
  if (typeof evidence !== "string") throw new Error("Source evidence must be a JSON object.");
  if (evidence.length > ATTENDANCE_IMPORT_EXCEPTION_EVIDENCE_MAX_CHARS_) {
    throw new Error("Source evidence exceeds the " +
      ATTENDANCE_IMPORT_EXCEPTION_EVIDENCE_MAX_CHARS_ + "-character storage limit.");
  }

  const target = getAttendanceImportExceptionSheet_(true);
  const { sheet, map } = target;
  const auditSheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const auditMap = getHeaderMap_(auditSheet);
  requireColumns_(auditMap, [
    "Log_ID", "Timestamp", "Actor_User_ID", "Actor_Role",
    "Action", "Entity_Type", "Entity_ID", "Details"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let appendedRow = 0;
  try {
    const now = new Date();
    const resolutionId = Utilities.getUuid();
    const row = new Array(sheet.getLastColumn()).fill("");
    row[map.Resolution_ID] = resolutionId;
    row[map.Preview_Key] = previewKey;
    row[map.Device_ID] = deviceId;
    row[map.Biometric_User_ID] = biometricUserId;
    row[map.Employee_ID] = employeeId;
    row[map.Work_Date] = workDate;
    row[map.Exception_Code] = exceptionCode;
    row[map.Classification] = classification;
    row[map.Reason] = reason;
    row[map.Source_Evidence_JSON] = evidence;
    row[map.Resolved_By] = actor.userId;
    row[map.Resolved_At] = now;
    appendedRow = sheet.getLastRow() + 1;
    sheet.appendRow(row);

    const auditRow = new Array(auditSheet.getLastColumn()).fill("");
    auditRow[auditMap.Log_ID] = Utilities.getUuid();
    auditRow[auditMap.Timestamp] = now;
    auditRow[auditMap.Actor_User_ID] = actor.userId;
    auditRow[auditMap.Actor_Role] = actor.role;
    auditRow[auditMap.Action] = "RESOLVE_ATTENDANCE_IMPORT_EXCEPTION";
    auditRow[auditMap.Entity_Type] = "ATTENDANCE_IMPORT_EXCEPTION";
    auditRow[auditMap.Entity_ID] = resolutionId;
    auditRow[auditMap.Details] = JSON.stringify({
      previewKey: previewKey, employeeId: employeeId, workDate: workDate,
      biometricUserId: biometricUserId, classification: classification,
      exceptionCode: exceptionCode
    });
    auditSheet.appendRow(auditRow);
    return { ok: true, resolutionId: resolutionId, message: "Exception review decision recorded. Original punch evidence was not changed." };
  } catch (error) {
    if (appendedRow && sheet.getLastRow() >= appendedRow) sheet.deleteRow(appendedRow);
    throw error;
  } finally {
    lock.releaseLock();
  }
}
