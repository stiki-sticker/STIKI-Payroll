/**
 * STIKI Payroll - Safe Audit Logging and Read-Only Audit API
 * Writes values using header names, preserving old columns.
 */

function writeAuditLog_(
  actorUserId,
  actorRole,
  action,
  entityType,
  entityId,
  details
) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);

  const required = [
    "Log_ID",
    "Timestamp",
    "Actor_User_ID",
    "Actor_Role",
    "Action",
    "Entity_Type",
    "Entity_ID",
    "Details"
  ];

  requireColumns_(map, required);

  const row = new Array(sheet.getLastColumn()).fill("");

  row[map.Log_ID] = Utilities.getUuid();
  row[map.Timestamp] = new Date();
  row[map.Actor_User_ID] = actorUserId || "SYSTEM";
  row[map.Actor_Role] = actorRole || "SYSTEM";
  row[map.Action] = action || "UNKNOWN_ACTION";
  row[map.Entity_Type] = entityType || "";
  row[map.Entity_ID] = entityId || "";
  row[map.Details] = typeof details === "string"
    ? details
    : JSON.stringify(details || {});

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    sheet.appendRow(row);
  } finally {
    lock.releaseLock();
  }

  return { ok: true };
}


/**
 * Admin/developer-only, read-only audit log listing.
 * Returns the newest records first and never changes audit data.
 */
function handleAuditApiAction_(action, body) {
  if (action !== "listAuditLogs") {
    throw new Error("Audit action not available.");
  }

  const authenticatedUser = requireAuthenticatedUser_(body.sessionToken);
  requireAdminOrDeveloper_(authenticatedUser);

  const requestedLimit = Number(body.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.min(Math.floor(requestedLimit), 300)
    : 300;

  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);

  const required = [
    "Log_ID",
    "Timestamp",
    "Actor_User_ID",
    "Actor_Role",
    "Action",
    "Entity_Type",
    "Entity_ID",
    "Details"
  ];
  requireColumns_(map, required);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return { ok: true, logs: [], total: 0, truncated: false };
  }

  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const total = values.length;
  const start = Math.max(0, total - limit);
  const newestFirst = values.slice(start).reverse();

  const logs = newestFirst.map(function(row) {
    const timestampValue = row[map.Timestamp];
    let timestamp = "";

    if (timestampValue instanceof Date && !isNaN(timestampValue.getTime())) {
      timestamp = timestampValue.toISOString();
    } else if (timestampValue !== null && timestampValue !== undefined) {
      timestamp = String(timestampValue);
    }

    return {
      logId: String(row[map.Log_ID] || ""),
      timestamp: timestamp,
      actorUserId: String(row[map.Actor_User_ID] || ""),
      actorRole: String(row[map.Actor_Role] || ""),
      action: String(row[map.Action] || ""),
      entityType: String(row[map.Entity_Type] || ""),
      entityId: String(row[map.Entity_ID] || ""),
      details: String(row[map.Details] || "")
    };
  });

  return {
    ok: true,
    logs: logs,
    total: total,
    truncated: total > logs.length
  };
}


/**
 * Appends audit evidence when the caller already holds ScriptLock.
 * Never call writeAuditLog_ from inside a locked transaction.
 */
function appendAuditLogLocked_(actorUserId, actorRole, action, entityType, entityId, details) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Log_ID", "Timestamp", "Actor_User_ID", "Actor_Role",
    "Action", "Entity_Type", "Entity_ID", "Details"
  ]);
  const row = new Array(sheet.getLastColumn()).fill("");
  row[map.Log_ID] = Utilities.getUuid();
  row[map.Timestamp] = new Date();
  row[map.Actor_User_ID] = actorUserId || "SYSTEM";
  row[map.Actor_Role] = actorRole || "SYSTEM";
  row[map.Action] = action || "UNKNOWN_ACTION";
  row[map.Entity_Type] = entityType || "";
  row[map.Entity_ID] = entityId || "";
  row[map.Details] = typeof details === "string" ? details : JSON.stringify(details || {});
  sheet.appendRow(row);
  return { ok: true };
}

/** Caller must hold ScriptLock. */
function auditLogEntryExistsLocked_(action, entityType, entityId) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Action", "Entity_Type", "Entity_ID"]);
  if (sheet.getLastRow() < 2) return false;
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  return rows.some(row =>
    String(row[map.Action] || "") === action &&
    String(row[map.Entity_Type] || "") === entityType &&
    String(row[map.Entity_ID] || "") === String(entityId)
  );
}
