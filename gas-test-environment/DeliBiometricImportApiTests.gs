/**
 * Read-only unit tests for DeliBiometricImportApi.gs.
 * Run runDeliBiometricImportUnitTests() in Apps Script. These tests do not
 * open or modify the database spreadsheet.
 */
function runDeliBiometricImportUnitTests() {
  const results = [];
  const source = {
    name: "Employee Attendance Record.xlsx",
    size: 1024,
    sha256: "a".repeat(64)
  };
  const sourceByName = {};
  sourceByName[source.name] = source;
  const base = {
    employeeId: "EMP-0001",
    biometricUserId: "BIO-1001",
    workDate: "2026-12-15",
    eventType: "TIME_IN",
    eventAt: "2026-12-15T08:00:00+08:00",
    sourceFileName: source.name,
    sourceSheet: "Employee Attendance Record",
    sourceRow: 12,
    sourceEvidence: { rawCell: "08:00", parsedTimes: ["08:00"] }
  };

  function assert(name, condition) {
    if (!condition) throw new Error("FAIL: " + name);
    results.push({ test: name, status: "PASS" });
  }

  function assertThrows(name, fn, expectedText) {
    let thrown = false;
    try { fn(); }
    catch (error) {
      thrown = true;
      if (expectedText && String(error.message || error).indexOf(expectedText) < 0) {
        throw new Error("FAIL: " + name + " — unexpected error: " + error.message);
      }
    }
    if (!thrown) throw new Error("FAIL: " + name + " — expected an error.");
    results.push({ test: name, status: "PASS" });
  }

  const first = deliImportNormalizeEvent_(base, 1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName);
  const second = deliImportNormalizeEvent_(base, 1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName);
  assert("event timestamp is parsed", first.eventAt instanceof Date && !isNaN(first.eventAt.getTime()));
  assert("request ID is deterministic for identical source evidence", first.requestId === second.requestId);
  assert("request ID uses Deli namespace", /^DELI_[a-f0-9]{56}$/.test(first.requestId));
  assert("device ID is retained for mapping revalidation", first.deviceId === "DELI-01");

  const changedSource = { name: source.name, size: source.size, sha256: "b".repeat(64) };
  const changed = deliImportNormalizeEvent_(base, 1, "DELI-01", "2026-12-01", "2026-12-31", {
    "Employee Attendance Record.xlsx": changedSource
  });
  assert("changed source fingerprint changes request ID", first.requestId !== changed.requestId);

  assertThrows("event outside reporting period is rejected", function () {
    deliImportNormalizeEvent_(
      Object.assign({}, base, { workDate: "2027-01-01", eventAt: "2027-01-01T08:00:00+08:00" }),
      1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName
    );
  }, "outside the submitted reporting period");

  assertThrows("timestamp without timezone is rejected", function () {
    deliImportNormalizeEvent_(
      Object.assign({}, base, { eventAt: "2026-12-15T08:00:00" }),
      1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName
    );
  }, "explicit timezone offset");

  assertThrows("unsupported event type is rejected", function () {
    deliImportNormalizeEvent_(
      Object.assign({}, base, { eventType: "ABSENT" }),
      1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName
    );
  }, "Unsupported attendance event type");

  assertThrows("unknown source file is rejected", function () {
    deliImportNormalizeEvent_(
      Object.assign({}, base, { sourceFileName: "unlisted.xlsx" }),
      1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName
    );
  }, "not in the batch manifest");

  assertThrows("invalid source row is rejected", function () {
    deliImportNormalizeEvent_(
      Object.assign({}, base, { sourceRow: 0 }),
      1, "DELI-01", "2026-12-01", "2026-12-31", sourceByName
    );
  }, "valid source sheet row");

  const manifest = deliImportNormalizeSourceFiles_([
    source,
    { name: "Abnormal Report.xlsx", size: 2048, sha256: "b".repeat(64) },
    { name: "Attendance Report.xlsx", size: 4096, sha256: "c".repeat(64) }
  ]);
  assert("exactly three source reports are normalized", manifest.length === 3);
  assertThrows("duplicate source filenames are rejected", function () {
    deliImportNormalizeSourceFiles_([source, source, {
      name: "Attendance Report.xlsx", size: 4096, sha256: "c".repeat(64)
    }]);
  }, "Duplicate source filenames");

  return {
    ok: true,
    testCount: results.length,
    results: results,
    note: "Pure validation tests only; no spreadsheet writes or live integration tests were performed."
  };
}
