
/**
 * STIKI Payroll - Login and Authentication Actions
 *
 * Internal functions. Only the API layer should expose them.
 */

function getLoginColumns_(sheet) {
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID",
    "Employee_ID",
    "Password_Hash",
    "Password_Salt",
    "Role",
    "Status",
    "Must_Change_Password",
    "Failed_Login_Attempts",
    "Locked_Until",
    "Last_Login_At",
    "Updated_At"
  ]);

  return map;
}


/**
 * Login using Employee ID and password.
 */
function loginUser_(employeeId, password) {
  employeeId = normalizeEmployeeId_(employeeId);

  if (
    !employeeId ||
    typeof password !== "string" ||
    password.length < 1 ||
    password.length > 256
  ) {
    throw new Error("Invalid employee ID or password.");
  }

  const sheet = getUsersSheet_();
  const map = getLoginColumns_(sheet);
  const lock = LockService.getScriptLock();

  lock.waitLock(10000);

  let user;
  let session;

  try {
    user = getUserByEmployeeId_(employeeId);

    if (!user) {
      throw new Error("Invalid employee ID or password.");
    }

    const row = sheet.getRange(
      user.rowNumber,
      1,
      1,
      sheet.getLastColumn()
    ).getValues()[0];

    const status = String(row[map.Status] || "").toUpperCase();

    if (status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
      throw new Error("Account is inactive or unavailable.");
    }

    const lockedUntil = row[map.Locked_Until]
      ? new Date(row[map.Locked_Until]).getTime()
      : 0;

    if (lockedUntil && lockedUntil > Date.now()) {
      throw new Error("Account temporarily locked. Try again later.");
    }

    if (!verifyPassword_(
      password,
      row[map.Password_Salt],
      row[map.Password_Hash]
    )) {
      let attempts = Number(row[map.Failed_Login_Attempts] || 0) + 1;

      if (attempts >= APP_CONFIG.AUTH.MAX_LOGIN_ATTEMPTS) {
        const unlockTime = new Date(
          Date.now() +
          APP_CONFIG.AUTH.LOCKOUT_MINUTES * 60 * 1000
        );

        sheet.getRange(user.rowNumber, map.Failed_Login_Attempts + 1)
          .setValue(0);

        sheet.getRange(user.rowNumber, map.Locked_Until + 1)
          .setValue(unlockTime);
      } else {
        sheet.getRange(user.rowNumber, map.Failed_Login_Attempts + 1)
          .setValue(attempts);
      }

      throw new Error("Invalid employee ID or password.");
    }

    // Successful login: clear failed attempts and update timestamp.
    sheet.getRange(user.rowNumber, map.Failed_Login_Attempts + 1)
      .setValue(0);

    sheet.getRange(user.rowNumber, map.Locked_Until + 1)
      .clearContent();

    sheet.getRange(user.rowNumber, map.Last_Login_At + 1)
      .setValue(new Date());

    sheet.getRange(user.rowNumber, map.Updated_At + 1)
      .setValue(new Date());

    session = createSessionUnlocked_(user.userId);

  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    user.userId,
    user.role,
    "LOGIN",
    "USER",
    user.userId,
    { employeeId: user.employeeId }
  );

  return {
    ok: true,
    token: session.token,
    expiresAt: session.expiresAt,
    user: {
      userId: user.userId,
      employeeId: user.employeeId,
      role: user.role,
      mustChangePassword: user.mustChangePassword
    }
  };
}


/**
 * Requires an active user session.
 */
function requireAuthenticatedUser_(token) {
  const session = validateSession_(token);

  if (!session) {
    throw new Error("Session expired or invalid. Please log in again.");
  }

  const user = getUserById_(session.userId);

  if (
    !user ||
    user.status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE
  ) {
    revokeSession_(token);
    throw new Error("Account is inactive or unavailable.");
  }

  return user;
}


/**
 * Changes the password of the authenticated account.
 */
function changeOwnPassword_(token, currentPassword, newPassword) {
  const user = requireAuthenticatedUser_(token);

  if (
    typeof currentPassword !== "string" ||
    typeof newPassword !== "string"
  ) {
    throw new Error("Invalid password information.");
  }

  const stored = getUserByEmployeeId_(user.employeeId);

  if (!stored || !verifyPassword_(
    currentPassword,
    stored.passwordSalt,
    stored.passwordHash
  )) {
    throw new Error("Current password is incorrect.");
  }

  if (currentPassword === newPassword) {
    throw new Error("New password must be different.");
  }

  const passwordData = hashPassword_(newPassword);
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Password_Hash",
    "Password_Salt",
    "Must_Change_Password",
    "Failed_Login_Attempts",
    "Locked_Until",
    "Updated_At"
  ]);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    sheet.getRange(stored.rowNumber, map.Password_Hash + 1)
      .setValue(passwordData.hash);

    sheet.getRange(stored.rowNumber, map.Password_Salt + 1)
      .setValue(passwordData.salt);

    sheet.getRange(stored.rowNumber, map.Must_Change_Password + 1)
      .setValue(false);

    sheet.getRange(stored.rowNumber, map.Failed_Login_Attempts + 1)
      .setValue(0);

    sheet.getRange(stored.rowNumber, map.Locked_Until + 1)
      .clearContent();

    sheet.getRange(stored.rowNumber, map.Updated_At + 1)
      .setValue(new Date());

  } finally {
    lock.releaseLock();
  }

  writeAuditLog_(
    user.userId,
    user.role,
    "CHANGE_PASSWORD",
    "USER",
    user.userId,
    {}
  );

  return {
    ok: true,
    message: "Password changed successfully."
  };
}


/**
 * Logs out the authenticated account.
 */
function logoutUser_(token) {
  const user = requireAuthenticatedUser_(token);

  revokeSession_(token);

  writeAuditLog_(
    user.userId,
    user.role,
    "LOGOUT",
    "USER",
    user.userId,
    {}
  );

  return {
    ok: true,
    message: "Logged out successfully."
  };
}
