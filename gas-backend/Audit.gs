
/**
 * STIKI Payroll - Safe Audit Logging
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
