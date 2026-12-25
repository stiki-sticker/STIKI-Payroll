
/**
 * STIKI Payroll - Firebase to STIKI Session Login
 *
 * Firebase verifies identity.
 * STIKI Users and Employees sheets determine authorization.
 */

function firebaseLogin_(idToken) {
  // 1. Verify Firebase identity.
  const identity = verifyFirebaseIdToken_(idToken);

  const usersSheet = getUsersSheet_();
  const usersMap = getHeaderMap_(usersSheet);

  const requiredUserColumns = [
    "User_ID",
    "Employee_ID",
    "Role",
    "Status",
    "Last_Login_At",
    "Updated_At",
    "Firebase_UID",
    "Email",
    "Email_Verified",
    "Must_Change_Password",
    "Account_Generation"
  ];

  requireColumns_(usersMap, requiredUserColumns);

  // 2. Prepare employee validation.
  const employeesSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeesMap = getHeaderMap_(employeesSheet);

  const requiredEmployeeColumns = [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name",
    "Email", "Status", "Position_ID"
  ];

  requireColumns_(employeesMap, requiredEmployeeColumns);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let user;
  let session;

  try {
    // 3. Find exactly one matching STIKI account.
    const userRows = usersSheet.getDataRange().getValues();
    const matches = [];

    for (let i = 1; i < userRows.length; i++) {
      const row = userRows[i];

      if (
        String(row[usersMap.Firebase_UID] || "").trim() ===
        identity.uid
      ) {
        matches.push({
          rowNumber: i + 1,
          row: row
        });
      }
    }

    if (matches.length !== 1) {
      throw new Error(
        "STIKI account authorization is unavailable."
      );
    }

    const match = matches[0];
    const row = match.row;

    // 4. Verify account email and status.
    const storedEmail = String(
      row[usersMap.Email] || ""
    ).trim().toLowerCase();

    const storedVerified =
      row[usersMap.Email_Verified] === true ||
      String(row[usersMap.Email_Verified]).toLowerCase() === "true";

    const status = String(
      row[usersMap.Status] || ""
    ).trim().toUpperCase();

    if (
      storedEmail !== identity.email ||
      identity.emailVerified !== true ||
      status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
    ) {
      throw new Error(
        "STIKI account authorization is unavailable."
      );
    }

    // Firebase is authoritative for email verification. Synchronize the
    // verified state into the STIKI Users sheet after token verification.
    if (!storedVerified) {
      usersSheet.getRange(
        match.rowNumber,
        usersMap.Email_Verified + 1
      ).setValue(true);
    }

    // 5. Validate account identifiers and role.
    const userId = String(
      row[usersMap.User_ID] || ""
    ).trim();

    const employeeId = String(
      row[usersMap.Employee_ID] || ""
    ).trim();

    const role = String(
      row[usersMap.Role] || ""
    ).trim().toUpperCase();

    if (!userId || !employeeId || !role) {
      throw new Error(
        "STIKI account record is incomplete."
      );
    }

    if (!Object.values(APP_CONFIG.ROLES).includes(role)) {
      throw new Error(
        "STIKI account role is invalid."
      );
    }

    // 6. Verify linked employee record.
    const employeeRows = employeesSheet.getDataRange().getValues();
    const employeeMatches = [];

    for (let i = 1; i < employeeRows.length; i++) {
      const employeeRow = employeeRows[i];

      if (
        String(employeeRow[employeesMap.Employee_ID] || "").trim() ===
        employeeId
      ) {
        employeeMatches.push(employeeRow);
      }
    }

    if (employeeMatches.length !== 1) {
      throw new Error(
        "Linked employee record is unavailable."
      );
    }

    const employee = employeeMatches[0];

    const fullName = [
      employee[employeesMap.First_Name],
      employee[employeesMap.Middle_Name],
      employee[employeesMap.Last_Name]
    ].map(value => String(value || "").trim()).filter(Boolean).join(" ");

    const positionId = String(employee[employeesMap.Position_ID] || "").trim();
    const positionTitle = getPositionTitle_(positionId);

    const employeeEmail = String(
      employee[employeesMap.Email] || ""
    ).trim().toLowerCase();

    const employeeStatus = String(
      employee[employeesMap.Status] || ""
    ).trim().toUpperCase();

    if (
      employeeEmail !== identity.email ||
      employeeStatus !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
    ) {
      throw new Error(
        "Linked employee account is not active or does not match."
      );
    }

    // 7. Interpret password-change flag.
    const mustChangePassword =
      row[usersMap.Must_Change_Password] === true ||
      String(row[usersMap.Must_Change_Password]).toLowerCase() === "true";

    // 8. Create STIKI session while holding the script lock.
    session = createSessionUnlocked_(userId);

    const now = new Date();

    usersSheet.getRange(
      match.rowNumber,
      usersMap.Last_Login_At + 1
    ).setValue(now);

    usersSheet.getRange(
      match.rowNumber,
      usersMap.Updated_At + 1
    ).setValue(now);

    user = {
      userId: userId,
      employeeId: employeeId,
      name: fullName || employeeId,
      fullName: fullName || employeeId,
      positionId: positionId,
      positionTitle: positionTitle,
      role: role,
      mustChangePassword: mustChangePassword
    };

  } finally {
    lock.releaseLock();
  }

  // 9. Record successful authentication.
  writeAuditLog_(
    user.userId,
    user.role,
    "FIREBASE_LOGIN",
    "USER",
    user.userId,
    {
      employeeId: user.employeeId,
      firebaseUid: identity.uid
    }
  );

  // 10. Return STIKI session.
  return {
    ok: true,
    message: "STIKI authentication successful.",
    token: session.token,
    expiresAt: session.expiresAt,
    user: user
  };
}


/**
 * Resolves an employee Position_ID to its human-readable Position_Title.
 * Returns an empty string when no position is assigned or found.
 */
function getPositionTitle_(positionId) {
  const target = String(positionId || "").trim();
  if (!target) return "";

  const sheet = getSheet_(APP_CONFIG.SHEETS.POSITIONS);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Position_ID", "Position_Title"]);

  const values = sheet.getDataRange().getValues();
  const matches = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][map.Position_ID] || "").trim() === target) {
      matches.push(String(values[i][map.Position_Title] || "").trim());
    }
  }
  if (matches.length > 1) {
    throw new Error("Duplicate Position_ID records detected. Please resolve the Positions sheet.");
  }
  return matches.length ? matches[0] : "";
}
