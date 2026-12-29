/**
 * STIKI Payroll - Biometric Device Mapping API
 *
 * Effective-dated mapping between external biometric IDs and STIKI employees.
 * Mapping records are never deleted. Reassignments close the previous
 * effective interval and create a new record under one script lock.
 */

function handleBiometricMappingApiAction_(action, body) {
  const user = requireAuthenticatedUser_(body.sessionToken);
  const actor = requireAdminOrDeveloper_(user);

  if (action === "listBiometricMappings") {
    return listBiometricMappings_();
  }
  if (action === "listBiometricMappingEmployees") {
    return {
      ok: true,
      employees: listBiometricMappingEmployees_()
    };
  }
  if (action === "saveBiometricMapping") {
    return saveBiometricMapping_(actor, body);
  }
  if (action === "deactivateBiometricMapping") {
    return deactivateBiometricMapping_(actor, body);
  }

  throw new Error("Biometric mapping action not available.");
}

function listBiometricMappings_() {
  const sheet = getSheet_(APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, BIOMETRIC_MAPPING_REQUIRED_HEADERS_);

  const employees = listBiometricMappingEmployees_();
  const employeeById = {};
  employees.forEach(function (employee) {
    employeeById[employee.employeeId] = employee;
  });

  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
    : [];

  const mappings = rows.map(function (row) {
    const employeeId = normalizeEmployeeId_(row[map.Employee_ID]);
    return {
      mappingId: String(row[map.Mapping_ID] || ""),
      deviceId: String(row[map.Device_ID] || ""),
      biometricUserId: String(row[map.Biometric_User_ID] || ""),
      employeeId: employeeId,
      employeeName: employeeById[employeeId] ? employeeById[employeeId].fullName : "",
      employeeStatus: employeeById[employeeId] ? employeeById[employeeId].status : "NOT_FOUND",
      effectiveFrom: biometricMappingDate_(row[map.Effective_From]),
      effectiveTo: biometricMappingDate_(row[map.Effective_To]),
      status: String(row[map.Status] || "").toUpperCase(),
      createdBy: String(row[map.Created_By] || ""),
      createdAt: biometricMappingTimestamp_(row[map.Created_At]),
      updatedBy: String(row[map.Updated_By] || ""),
      updatedAt: biometricMappingTimestamp_(row[map.Updated_At])
    };
  });

  mappings.sort(function (a, b) {
    return b.effectiveFrom.localeCompare(a.effectiveFrom) ||
      a.deviceId.localeCompare(b.deviceId) ||
      a.biometricUserId.localeCompare(b.biometricUserId);
  });

  return { ok: true, mappings: mappings };
}

function listBiometricMappingEmployees_() {
  return listEmployees_().filter(function (employee) {
    return employee.status !== "PERMANENTLY_DELETED";
  }).map(function (employee) {
    return {
      employeeId: employee.employeeId,
      fullName: employee.fullName,
      departmentName: employee.departmentName,
      status: employee.status
    };
  });
}

function saveBiometricMapping_(actor, body) {
  const deviceId = biometricMappingText_(body.deviceId, "Device ID", 100);
  const biometricUserId = biometricMappingText_(body.biometricUserId, "Biometric User ID", 100);
  const employeeId = normalizeEmployeeId_(body.employeeId);
  const effectiveFrom = biometricMappingParseDate_(body.effectiveFrom, "Effective from");
  const effectiveTo = body.effectiveTo
    ? biometricMappingParseDate_(body.effectiveTo, "Effective to")
    : "";

  if (!employeeId) throw new Error("A STIKI Employee ID is required.");
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw new Error("Effective to cannot be earlier than effective from.");
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, BIOMETRIC_MAPPING_REQUIRED_HEADERS_);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  let result;
  let previousAssignment = null;
  let previousRowSnapshot = null;
  let appendedMappingRow = 0;
  try {
    const today = Utilities.formatDate(new Date(), APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
    const employee = biometricMappingFindEmployee_(employeeId);
    if (!employee) throw new Error("The selected STIKI employee was not found.");
    if (employee.permanentlyDeleted) {
      throw new Error("A permanently deleted employee cannot receive a biometric mapping.");
    }
    if (employee.status !== "ACTIVE" &&
        (!effectiveTo || effectiveTo >= today)) {
      throw new Error(
        "Inactive or archived employees can only be linked to a completed historical biometric period."
      );
    }

    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
      : [];

    const sameIdentity = [];
    rows.forEach(function (row, index) {
      if (
        String(row[map.Device_ID] || "").trim().toUpperCase() === deviceId.toUpperCase() &&
        String(row[map.Biometric_User_ID] || "").trim().toUpperCase() === biometricUserId.toUpperCase()
      ) {
        sameIdentity.push({ row: row, rowNumber: index + 2 });
      }
    });

    // Detect the one open ACTIVE assignment that may be closed automatically
    // as part of a forward reassignment. All other overlapping intervals block.
    const openAssignments = sameIdentity.filter(function (entry) {
      return !biometricMappingDate_(entry.row[map.Effective_To]) &&
        String(entry.row[map.Status] || "").toUpperCase() === "ACTIVE";
    });
    if (openAssignments.length > 1) {
      throw new Error("Multiple open assignments exist for this biometric ID. Resolve the mapping data before continuing.");
    }

    const newEnd = effectiveTo || "9999-12-31";
    sameIdentity.forEach(function (entry) {
      if (openAssignments.length === 1 && entry.rowNumber === openAssignments[0].rowNumber) return;

      const oldStart = biometricMappingDate_(entry.row[map.Effective_From]);
      const oldEndValue = biometricMappingDate_(entry.row[map.Effective_To]);
      const oldStatus = String(entry.row[map.Status] || "").toUpperCase();

      // A future-effective mapping deactivated before it starts is a cancelled
      // assignment, not a historical attendance interval. Whether it had a
      // planned end date or not, retain the row for history but allow reuse.
      if (oldStatus === "INACTIVE" && oldStart > today) return;

      const oldEnd = oldEndValue || "9999-12-31";
      if (effectiveFrom <= oldEnd && oldStart <= newEnd) {
        throw new Error(
          "This device and biometric ID already have a mapping during the selected effective dates. The effective dates cannot overlap."
        );
      }
    });

    // Forward reassignment closes the previous open assignment the day before
    // the new assignment begins. Bounded historical assignments are untouched.
    if (openAssignments.length === 1) {
      const previous = openAssignments[0];
      const previousStart = biometricMappingDate_(previous.row[map.Effective_From]);

      // Do not retroactively rewrite an open assignment. Historical mappings
      // may be created when no open assignment exists, but changing an
      // existing assignment must take effect on a future date so previously
      // imported attendance keeps its original employee attribution.
      if (effectiveFrom <= today) {
        throw new Error(
          "An existing active mapping can only be reassigned from a future date. " +
          "Use a separate historical mapping only when no active assignment overlaps."
        );
      }
      if (effectiveFrom <= previousStart) {
        throw new Error("A reassignment must start after the existing assignment's effective-from date.");
      }
      const closeDate = biometricMappingAddDays_(effectiveFrom, -1);
      previousAssignment = {
        mappingId: String(previous.row[map.Mapping_ID] || ""),
        employeeId: normalizeEmployeeId_(previous.row[map.Employee_ID]),
        effectiveFrom: previousStart,
        effectiveTo: closeDate
      };
      previousRowSnapshot = {
        rowNumber: previous.rowNumber,
        values: previous.row.slice()
      };
      sheet.getRange(previous.rowNumber, map.Effective_To + 1).setValue(closeDate);
      sheet.getRange(previous.rowNumber, map.Updated_By + 1).setValue(actor.userId);
      sheet.getRange(previous.rowNumber, map.Updated_At + 1).setValue(new Date());
    }

    const now = new Date();
    const mappingId = Utilities.getUuid();
    const newRow = new Array(sheet.getLastColumn()).fill("");
    newRow[map.Mapping_ID] = mappingId;
    newRow[map.Device_ID] = deviceId;
    newRow[map.Biometric_User_ID] = biometricUserId;
    newRow[map.Employee_ID] = employeeId;
    newRow[map.Effective_From] = effectiveFrom;
    newRow[map.Effective_To] = effectiveTo;
    newRow[map.Status] = "ACTIVE";
    newRow[map.Created_By] = actor.userId;
    newRow[map.Created_At] = now;
    newRow[map.Updated_By] = actor.userId;
    newRow[map.Updated_At] = now;
    appendedMappingRow = sheet.getLastRow() + 1;
    sheet.appendRow(newRow);

    // Write the mapping and its audit evidence under the same script lock.
    // If audit persistence fails, restore the previous assignment and remove
    // the newly appended mapping so no unaudited change remains.
    appendBiometricMappingAuditLocked_(actor.userId, actor.role,
      "CREATE_BIOMETRIC_MAPPING", "BIOMETRIC_MAPPING", mappingId, {
        deviceId: deviceId,
        biometricUserId: biometricUserId,
        employeeId: employeeId,
        effectiveFrom: effectiveFrom,
        effectiveTo: effectiveTo || null,
        previousAssignment: previousAssignment
      });

    result = {
      ok: true,
      mappingId: mappingId,
      message: "Biometric mapping saved."
    };
  } catch (error) {
    if (appendedMappingRow && sheet.getLastRow() >= appendedMappingRow) {
      sheet.deleteRow(appendedMappingRow);
    }
    if (previousRowSnapshot) {
      sheet.getRange(previousRowSnapshot.rowNumber, 1, 1, previousRowSnapshot.values.length)
        .setValues([previousRowSnapshot.values]);
    }
    throw error;
  } finally {
    lock.releaseLock();
  }

  return result;
}

function deactivateBiometricMapping_(actor, body) {
  const mappingId = String(body.mappingId || "").trim();
  if (!mappingId) throw new Error("Mapping ID is required.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.BIOMETRIC_MAPPINGS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, BIOMETRIC_MAPPING_REQUIRED_HEADERS_);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  let auditDetails;
  let previousRowSnapshot = null;
  try {
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
      : [];
    const matches = [];
    rows.forEach(function (row, index) {
      if (String(row[map.Mapping_ID] || "") === mappingId) {
        matches.push({ row: row, rowNumber: index + 2 });
      }
    });
    if (matches.length !== 1) throw new Error(matches.length ? "Duplicate mapping IDs detected." : "Biometric mapping not found.");

    const match = matches[0];
    const previousStatus = String(match.row[map.Status] || "").toUpperCase();
    if (previousStatus !== "ACTIVE") {
      throw new Error("Only an active mapping can be deactivated.");
    }

    const now = new Date();
    const effectiveFrom = biometricMappingDate_(match.row[map.Effective_From]);
    const existingEffectiveTo = biometricMappingDate_(match.row[map.Effective_To]);
    const today = Utilities.formatDate(now, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");

    previousRowSnapshot = {
      rowNumber: match.rowNumber,
      values: match.row.slice()
    };

    // A started mapping is closed today (or at its already earlier end date).
    // A not-yet-effective mapping is cancelled without manufacturing a
    // backwards or zero-length date interval; its INACTIVE status prevents use.
    let effectiveTo = existingEffectiveTo;
    if (!effectiveTo && effectiveFrom <= today) effectiveTo = today;
    if (effectiveTo && effectiveFrom <= today && effectiveTo > today) effectiveTo = today;

    sheet.getRange(match.rowNumber, map.Status + 1).setValue("INACTIVE");
    if (effectiveTo) {
      sheet.getRange(match.rowNumber, map.Effective_To + 1).setValue(effectiveTo);
    }
    sheet.getRange(match.rowNumber, map.Updated_By + 1).setValue(actor.userId);
    sheet.getRange(match.rowNumber, map.Updated_At + 1).setValue(now);

    auditDetails = {
      deviceId: String(match.row[map.Device_ID] || ""),
      biometricUserId: String(match.row[map.Biometric_User_ID] || ""),
      employeeId: normalizeEmployeeId_(match.row[map.Employee_ID]),
      effectiveFrom: effectiveFrom,
      effectiveTo: effectiveTo || null,
      previousStatus: previousStatus,
      newStatus: "INACTIVE"
    };

    appendBiometricMappingAuditLocked_(actor.userId, actor.role,
      "DEACTIVATE_BIOMETRIC_MAPPING", "BIOMETRIC_MAPPING", mappingId, auditDetails);
  } catch (error) {
    if (previousRowSnapshot) {
      sheet.getRange(previousRowSnapshot.rowNumber, 1, 1, previousRowSnapshot.values.length)
        .setValues([previousRowSnapshot.values]);
    }
    throw error;
  } finally {
    lock.releaseLock();
  }

  return { ok: true, mappingId: mappingId, message: "Biometric mapping deactivated." };
}


/**
 * Appends audit evidence while the caller already holds ScriptLock.
 * Do not call writeAuditLog_ here: it acquires the same lock itself.
 */
function appendBiometricMappingAuditLocked_(actorUserId, actorRole, action, entityType, entityId, details) {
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
  row[map.Details] = JSON.stringify(details || {});
  sheet.appendRow(row);
}

function biometricMappingFindEmployee_(employeeId) {
  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "Status", "Permanently_Deleted_At"]);
  const rows = sheet.getDataRange().getValues();
  const matches = rows.slice(1).filter(function (row) {
    return normalizeEmployeeId_(row[map.Employee_ID]) === employeeId;
  });
  if (matches.length > 1) throw new Error("Duplicate Employee_ID records detected.");
  if (!matches.length) return null;
  return {
    permanentlyDeleted: Boolean(matches[0][map.Permanently_Deleted_At]),
    status: normalizeStatus_(matches[0][map.Status])
  };
}

function biometricMappingText_(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw new Error(label + " is required.");
  if (text.length > maxLength) throw new Error(label + " is too long.");
  if (/[\u0000-\u001F]/.test(text)) throw new Error(label + " contains invalid characters.");
  return text;
}

function biometricMappingParseDate_(value, label) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new Error(label + " must use YYYY-MM-DD.");
  }
  const parsed = new Date(text + "T00:00:00Z");
  if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    throw new Error(label + " is not a valid date.");
  }
  return text;
}

function biometricMappingDate_(value) {
  if (!value) return "";
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd");
  }
  const text = String(value).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function biometricMappingTimestamp_(value) {
  if (!value) return "";
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
  }
  return String(value);
}

function biometricMappingAddDays_(dateText, days) {
  const date = new Date(dateText + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const BIOMETRIC_MAPPING_REQUIRED_HEADERS_ = [
  "Mapping_ID", "Device_ID", "Biometric_User_ID", "Employee_ID",
  "Effective_From", "Effective_To", "Status", "Created_By",
  "Created_At", "Updated_By", "Updated_At"
];
