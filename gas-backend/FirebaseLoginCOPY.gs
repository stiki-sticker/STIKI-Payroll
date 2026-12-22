
/**
 * STIKI Payroll - Firebase to STIKI Session Login
 *
 * Firebase verifies identity.
 * STIKI Users sheet determines authorization and role.
 */

function firebaseLogin_(idToken) {
  const identity = verifyFirebaseIdToken_(idToken);

  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

 const required = [
  "User_ID",
  "Employee_ID",
  "Role",
  "Status",
  "Must_Change_Password",
  "Last_Login_At",
  "Updated_At",
  "Firebase_UID",
  "Email",
  "Email_Verified"
];

  requireColumns_(map, required);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let user;
  let session;

  try {
    const rows = sheet.getDataRange().getValues();
    const matches = [];

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];

      if (
        String(row[map.Firebase_UID] || "").trim() === identity.uid
      ) {
        matches.push({
          rowNumber: i + 1,
          row: row
        });
      }
    }

    if (matches.length !== 1) {
      throw new Error("STIKI account authorization is unavailable.");
    }

    const match = matches[0];
    const row = match.row;

    const storedEmail = String(
      row[map.Email] || ""
    ).trim().toLowerCase();

    const storedVerified = row[map.Email_Verified] === true ||
      String(row[map.Email_Verified]).toLowerCase() === "true";

    const status = String(
      row[map.Status] || ""
    ).trim().toUpperCase();

    if (
      storedEmail !== identity.email ||
      !storedVerified ||
      status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
    ) {
      throw new Error("STIKI account authorization is unavailable.");
    }

    const userId = String(row[map.User_ID] || "").trim();
    const employeeId = String(row[map.Employee_ID] || "").trim();
    const role = String(row[map.Role] || "").trim().toUpperCase();

if (!userId || !employeeId || !role) {
  throw new Error("STIKI account record is incomplete.");
}

if (!Object.values(APP_CONFIG.ROLES).includes(role)) {
  throw new Error("STIKI account role is invalid.");
}

    // Issue a normal STIKI session while already holding the lock.
    session = createSessionUnlocked_(userId);

    const now = new Date();

    sheet.getRange(match.rowNumber, map.Last_Login_At + 1)
      .setValue(now);

    sheet.getRange(match.rowNumber, map.Updated_At + 1)
      .setValue(now);

    user = {
      userId: userId,
      employeeId: employeeId,
      role: role,
    mustChangePassword:
  row[map.Must_Change_Password] === true ||
  String(row[map.Must_Change_Password]).toLowerCase() === "true"
    };

  } finally {
    lock.releaseLock();
  }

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

  return {
    ok: true,
    message: "STIKI authentication successful.",
    token: session.token,
    expiresAt: session.expiresAt,
    user: user
  };
}
