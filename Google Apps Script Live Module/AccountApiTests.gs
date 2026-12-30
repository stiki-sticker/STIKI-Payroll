/**
 * STIKI Payroll - Account Authorization Tests
 *
 * Non-destructive tests for pure role policies and public response shape.
 * These tests do not call Firebase, read Sheets, or mutate user records.
 */

function runAccountAuthorizationTests() {
  const results = [];
  let passed = 0;
  let failed = 0;

  function check(name, condition) {
    if (condition) {
      passed++;
      results.push({ test: name, status: "PASS" });
    } else {
      failed++;
      results.push({ test: name, status: "FAIL" });
    }
  }

  check(
    "Developer can manage Admin role",
    (function() {
      try { assertCanManageRole_(APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.ADMIN); return true; }
      catch (error) { return false; }
    })()
  );

  check(
    "Developer can manage Employee role",
    (function() {
      try { assertCanManageRole_(APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.EMPLOYEE); return true; }
      catch (error) { return false; }
    })()
  );

  check(
    "Admin can manage Employee role",
    (function() {
      try { assertCanManageRole_(APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.EMPLOYEE); return true; }
      catch (error) { return false; }
    })()
  );

  check(
    "Admin cannot manage Admin role",
    (function() {
      try { assertCanManageRole_(APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.ADMIN); return false; }
      catch (error) { return true; }
    })()
  );

  check(
    "Employee cannot manage accounts",
    (function() {
      try { assertCanManageRole_(APP_CONFIG.ROLES.EMPLOYEE, APP_CONFIG.ROLES.EMPLOYEE); return false; }
      catch (error) { return true; }
    })()
  );

  check(
    "Developer role cannot be created through account management",
    (function() {
      try { assertCanManageRole_(APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.DEVELOPER); return false; }
      catch (error) { return true; }
    })()
  );

  check("Developer can view Developer accounts",
    canViewAccountRole_(APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.DEVELOPER));
  check("Developer can view Admin accounts",
    canViewAccountRole_(APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.ADMIN));
  check("Developer can view Employee accounts",
    canViewAccountRole_(APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.EMPLOYEE));
  check("Admin can view Employee accounts",
    canViewAccountRole_(APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.EMPLOYEE));
  check("Admin cannot view Admin accounts",
    !canViewAccountRole_(APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.ADMIN));
  check("Admin cannot view Developer accounts",
    !canViewAccountRole_(APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.DEVELOPER));
  check("Employee cannot view account directory",
    !canViewAccountRole_(APP_CONFIG.ROLES.EMPLOYEE, APP_CONFIG.ROLES.EMPLOYEE));

  const safe = publicUserContext_({
    userId: "USR-TEST",
    employeeId: "EMP-TEST",
    role: "EMPLOYEE",
    mustChangePassword: false,
    passwordHash: "must-not-appear",
    passwordSalt: "must-not-appear",
    firebaseUid: "must-not-appear",
    email: "private@example.com"
  });

  const safeKeys = Object.keys(safe).sort().join(",");
  check(
    "Public user context exposes only approved fields",
    safeKeys === "employeeId,mustChangePassword,role,userId" &&
      !JSON.stringify(safe).includes("must-not-appear") &&
      !JSON.stringify(safe).includes("private@example.com")
  );

  const report = { passed: passed, failed: failed, results: results };
  console.log(JSON.stringify(report, null, 2));

  if (failed) {
    throw new Error("Account authorization tests failed: " + failed);
  }

  return report;
}
