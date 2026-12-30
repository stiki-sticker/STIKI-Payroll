
/**
 * STIKI Payroll - One-time Firebase Developer Bootstrap
 *
 * Restricted to one approved, recently authenticated Firebase identity.
 * Creates exactly one Developer account and one STIKI session.
 */

function bootstrapDeveloperAccount_(idToken) {
  const properties = PropertiesService.getScriptProperties();

  // 1. Verify Firebase identity.
  const identity = verifyFirebaseIdToken_(idToken);

  // 2. Require enabled bootstrap.
  if (
    properties.getProperty("STIKI_DEVELOPER_BOOTSTRAP_ENABLED") !== "true"
  ) {
    throw new Error("Developer bootstrap is disabled.");
  }

  // 3. Require recent authentication (within 10 minutes).
  const nowSeconds = Math.floor(Date.now() / 1000);

  if (
    !Number.isFinite(identity.authTime) ||
    nowSeconds - identity.authTime > 600 ||
    identity.authTime > nowSeconds
  ) {
    throw new Error(
      "Please sign in again before initializing Developer access."
    );
  }

  // 4. Read approved configuration.
  const approvedUid = String(
    properties.getProperty("STIKI_DEVELOPER_FIREBASE_UID") || ""
  ).trim();

  const approvedEmail = String(
    properties.getProperty("STIKI_DEVELOPER_EMAIL") || ""
  ).trim().toLowerCase();

  const employeeId = normalizeEmployeeId_(
    properties.getProperty("STIKI_DEVELOPER_EMPLOYEE_ID") || ""
  );

  if (!approvedUid || !approvedEmail || !employeeId) {
    throw new Error("Developer bootstrap configuration is incomplete.");
  }

  if (
    identity.uid !== approvedUid ||
    identity.email !== approvedEmail ||
    identity.emailVerified !== true
  ) {
    throw new Error(
      "This Firebase account is not authorized for bootstrap."
    );
  }

  // 5. Verify exactly one active employee record.
  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);

  requireColumns_(
    employeeMap,
    ["Employee_ID", "Email", "Status"]
  );

  const employeeRows = employeeSheet.getDataRange().getValues();
  const employeeMatches = [];

  for (let i = 1; i < employeeRows.length; i++) {
    const row = employeeRows[i];

    if (
      normalizeEmployeeId_(row[employeeMap.Employee_ID]) === employeeId
    ) {
      employeeMatches.push(row);
    }
  }

  if (employeeMatches.length !== 1) {
    throw new Error(
      "Exactly one matching employee record is required."
    );
  }

  const employee = employeeMatches[0];

  const employeeEmail = String(
    employee[employeeMap.Email] || ""
  ).trim().toLowerCase();

  const employeeStatus = String(
    employee[employeeMap.Status] || ""
  ).trim().toUpperCase();

  if (
    employeeEmail !== approvedEmail ||
    employeeStatus !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
  ) {
    throw new Error(
      "Employee record is inactive or does not match the approved identity."
    );
  }

  // 6. Verify Users sheet structure.
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  const required = [
    "User_ID",
    "Google_Email",
    "Employee_ID",
    "Role",
    "Status",
    "Created_At",
    "Created_By",
    "Password_Hash",
    "Password_Salt",
    "Must_Change_Password",
    "Failed_Login_Attempts",
    "Locked_Until",
    "Last_Login_At",
    "Updated_At",
    "Firebase_UID",
    "Email",
    "Email_Verified",
    "Account_Generation"
  ];

  requireColumns_(map, required);

  // 7. Create account under a script lock.
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let userId;
  let session;
  let auditError = null;

  try {
    // Recheck bootstrap flag while holding lock.
    if (
      properties.getProperty("STIKI_DEVELOPER_BOOTSTRAP_ENABLED") !== "true"
    ) {
      throw new Error(
        "Developer bootstrap has already been used or disabled."
      );
    }

    // Check all existing accounts for duplicates.
    const rows = sheet.getDataRange().getValues();

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];

      const existingEmployeeId = normalizeEmployeeId_(
        row[map.Employee_ID]
      );

      const existingUid = String(
        row[map.Firebase_UID] || ""
      ).trim();

      const existingEmail = String(
        row[map.Email] || row[map.Google_Email] || ""
      ).trim().toLowerCase();

      if (
        existingEmployeeId === employeeId ||
        existingUid === approvedUid ||
        existingEmail === approvedEmail
      ) {
        throw new Error(
          "A matching STIKI account already exists. Bootstrap refused."
        );
      }
    }

    // Prepare Developer account.
    userId = "USR-" + Utilities.getUuid();
    const now = new Date();

    const newRow = new Array(sheet.getLastColumn()).fill("");

    newRow[map.User_ID] = userId;
    newRow[map.Account_Generation] = Utilities.getUuid();
    newRow[map.Google_Email] = approvedEmail;
    newRow[map.Employee_ID] = employeeId;
    newRow[map.Role] = APP_CONFIG.ROLES.DEVELOPER;
    newRow[map.Status] = APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
    newRow[map.Created_At] = now;
    newRow[map.Created_By] = "FIREBASE_BOOTSTRAP";
    newRow[map.Password_Hash] = "";
    newRow[map.Password_Salt] = "";
    newRow[map.Must_Change_Password] = false;
    newRow[map.Failed_Login_Attempts] = 0;
    newRow[map.Locked_Until] = "";
    newRow[map.Last_Login_At] = now;
    newRow[map.Updated_At] = now;
    newRow[map.Firebase_UID] = approvedUid;
    newRow[map.Email] = approvedEmail;
    newRow[map.Email_Verified] = true;

    sheet.appendRow(newRow);

    // Issue session while already holding lock.
    session = createSessionUnlocked_(userId);

    // Disable one-time bootstrap.
    properties.setProperty(
      "STIKI_DEVELOPER_BOOTSTRAP_ENABLED",
      "false"
    );

  } finally {
    lock.releaseLock();
  }

  // 8. Record audit event after releasing lock.
  try {
    writeAuditLog_(
      userId,
      APP_CONFIG.ROLES.DEVELOPER,
      "DEVELOPER_BOOTSTRAP",
      "USER",
      userId,
      {
        employeeId: employeeId,
        firebaseUid: approvedUid,
        email: approvedEmail
      }
    );
  } catch (error) {
    auditError = String(error);
    console.error("Developer bootstrap audit failure: " + auditError);
  }

  // Do not discard a successfully created session because audit logging failed.
  return {
    ok: true,
    message: "Developer account initialized.",
    token: session.token,
    expiresAt: session.expiresAt,
    auditLogged: auditError === null,
    user: {
      userId: userId,
      employeeId: employeeId,
      role: APP_CONFIG.ROLES.DEVELOPER,
      mustChangePassword: false
    }
  };
}
