/**
 * STIKI Payroll - Audit Log Read API
 * Read-only access for authenticated administrators and developers.
 */

function handleAuditApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  requireAdminOrDeveloper_(user);
  if (action !== "listAuditLogs") throw new Error("Audit action not available.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.AUDIT_LOGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, [
    "Log_ID", "Timestamp", "Actor_User_ID", "Actor_Role",
    "Action", "Entity_Type", "Entity_ID", "Details"
  ]);

  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];

  const logs = rows.map(function(row) {
    const timestamp = row[map.Timestamp] instanceof Date
      ? Utilities.formatDate(row[map.Timestamp], APP_CONFIG.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX")
      : String(row[map.Timestamp] || "");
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
  }).sort(function(a, b) {
    return b.timestamp.localeCompare(a.timestamp);
  });

  const total = logs.length;
  const limit = Math.min(Math.max(Number(body.limit) || 200, 1), 500);
  return { ok: true, logs: logs.slice(0, limit), total: total, truncated: total > limit };
}