/**
 * STIKI Payroll - Firebase-backed Account Provisioning
 *
 * Firebase owns authentication credentials.
 * Google Sheets owns STIKI account authorization and employee linkage.
 *
 * New User_ID values use the sequential STIKI-#### format.
 * The ID generator must be called while holding the script lock.
 */

/**
 * Returns the next available STIKI-#### identifier.
 *
 * IMPORTANT: Call only while holding LockService.getScriptLock().
 * Scans the authoritative Users.User_ID column and chooses the next
 * number above the current maximum. Existing IDs are never reassigned.
 */
function getNextStikiUserIdUnlocked_() {
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["User_ID"]);

  const lastRow = sheet.getLastRow();
  let maxNumber = 0;

  if (lastRow >= 2) {
    const values = sheet
      .getRange(2, map.User_ID + 1, lastRow - 1, 1)
      .getDisplayValues();

    values.forEach(function (row) {
      const userId = String(row[0] || "").trim();
      const match = userId.match(/^STIKI-(\d+)$/i);

      if (match) {
        const number = Number(match[1]);
        if (Number.isSafeInteger(number) && number > maxNumber) {
          maxNumber = number;
        }
      }
    });
  }

  const nextNumber = maxNumber + 1;
  if (!Number.isSafeInteger(nextNumber)) {
    throw new Error("Unable to generate the next STIKI User ID.");
  }

  return "STIKI-" + String(nextNumber).padStart(4, "0");
}

function createFirebaseLinkedUserAccount_(actor, data) {
  if (!data) throw new Error("Account information is required.");

  const employeeId = normalizeEmployeeId_(data.employeeId);
  const role = normalizeRole_(data.role);

  if (!employeeId) throw new Error("Employee ID is required.");
  if (![APP_CONFIG.ROLES.ADMIN, APP_CONFIG.ROLES.EMPLOYEE].includes(role)) {
    throw new Error("Invalid account role.");
  }

  // Check authorization before creating any external Firebase identity.
  const currentActor = assertActor_(actor);
  assertCanManageRole_(currentActor.role, role);

  assertEmployeeNotPermanentlyDeleted_(employeeId);
  const employee = getEmployeeForProvisioning_(employeeId);
  const usersSheet = getUsersSheet_();
  const usersMap = getHeaderMap_(usersSheet);

  requireColumns_(usersMap, [
    "User_ID", "Google_Email", "Employee_ID", "Role", "Status",
    "Created_At", "Created_By", "Password_Hash", "Password_Salt",
    "Must_Change_Password", "Failed_Login_Attempts", "Locked_Until",
    "Last_Login_At", "Updated_At", "Firebase_UID", "Email",
    "Email_Verified", "Account_Generation"
  ]);

  // Do an early duplicate check. The definitive check is repeated under lock.
  if (getUserByEmployeeId_(employeeId)) {
    throw new Error("An STIKI account already exists for this employee.");
  }

  const firebaseIdentity = createFirebaseIdentity_(employee.email);
  let accountWritten = false;
  let newUserId = "";

  try {
    // Send both emails before committing the STIKI authorization record.
    // The employee verifies their address and chooses their own password.
    sendFirebaseVerificationEmail_(firebaseIdentity.idToken);
    sendFirebasePasswordResetEmail_(employee.email);

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);

    try {
      const lockedActor = assertActor_(actor);
      assertCanManageRole_(lockedActor.role, role);

      if (getUserByEmployeeId_(employeeId)) {
        throw new Error("An STIKI account already exists for this employee.");
      }

      assertEmployeeNotPermanentlyDeleted_(employeeId);
      const latestEmployee = getEmployeeForProvisioning_(employeeId);
      if (latestEmployee.email !== employee.email) {
        throw new Error("The employee email changed during provisioning. Please retry.");
      }

      // Generate the ID inside the same lock that protects the append.
      newUserId = getNextStikiUserIdUnlocked_();
      const row = new Array(usersSheet.getLastColumn()).fill("");

      row[usersMap.User_ID] = newUserId;
      row[usersMap.Account_Generation] = Utilities.getUuid();
      row[usersMap.Google_Email] = employee.email;
      row[usersMap.Employee_ID] = employeeId;
      row[usersMap.Role] = role;
      row[usersMap.Status] = APP_CONFIG.ACCOUNT_STATUS.ACTIVE;
      row[usersMap.Created_At] = new Date();
      row[usersMap.Created_By] = lockedActor.userId;
      row[usersMap.Password_Hash] = "";
      row[usersMap.Password_Salt] = "";
      row[usersMap.Must_Change_Password] = false;
      row[usersMap.Failed_Login_Attempts] = 0;
      row[usersMap.Locked_Until] = "";
      row[usersMap.Last_Login_At] = "";
      row[usersMap.Updated_At] = new Date();
      row[usersMap.Firebase_UID] = firebaseIdentity.uid;
      row[usersMap.Email] = employee.email;
      row[usersMap.Email_Verified] = false;

      usersSheet.appendRow(row);
      accountWritten = true;
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    // Avoid leaving an orphan Firebase identity when the STIKI account
    // could not be committed. Rollback failure is logged for manual review.
    if (!accountWritten) {
      deleteFirebaseIdentity_(firebaseIdentity.idToken);
    }
    throw error;
  }

  // The account is committed at this point. Send the branded invitation
  // separately so a mail-delivery issue cannot roll back or hide the account.
  let brandedInvitationEmailSent = false;
  try {
    sendBrandedEmployeeInvitation_(employeeId, newUserId);
    brandedInvitationEmailSent = true;
  } catch (invitationError) {
    console.error("Branded employee invitation failed for " + employeeId + ": " + invitationError.message);
  }

  try {
    writeAuditLog_(
      actor.userId,
      normalizeRole_(actor.role),
      "CREATE_FIREBASE_USER",
      "USER",
      newUserId,
      {
        employeeId: employeeId,
        role: role,
        email: employee.email,
        brandedInvitationEmailSent: brandedInvitationEmailSent
      }
    );
  } catch (auditError) {
    console.error("Firebase account audit log failed: " + auditError.message);
  }

  return {
    ok: true,
    userId: newUserId,
    employeeId: employeeId,
    role: role,
    email: employee.email,
    status: APP_CONFIG.ACCOUNT_STATUS.ACTIVE,
    emailVerificationSent: true,
    passwordSetupEmailSent: true,
    brandedInvitationEmailSent: brandedInvitationEmailSent
  };
}

/**
 * Sends Firebase's password-reset email and revokes STIKI sessions.
 * No local password hashes are created or changed.
 */
function sendFirebaseAccountPasswordReset_(actor, targetUserId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  let currentActor;
  let target;
  let email;

  try {
    currentActor = assertActor_(actor);
    target = getUserById_(targetUserId);

    if (!target) throw new Error("Target account not found.");
    if (target.employeeId) assertEmployeeNotPermanentlyDeleted_(target.employeeId);

    if (
      target.role === APP_CONFIG.ROLES.DEVELOPER &&
      currentActor.role !== APP_CONFIG.ROLES.DEVELOPER
    ) {
      throw new Error("Administrators cannot reset the developer password.");
    }

    if (
      currentActor.role === APP_CONFIG.ROLES.ADMIN &&
      target.role !== APP_CONFIG.ROLES.EMPLOYEE
    ) {
      throw new Error("Administrators can only reset employee passwords.");
    }

    const sheet = getUsersSheet_();
    const map = getHeaderMap_(sheet);
    requireColumns_(map, ["Email", "Firebase_UID", "Updated_At"]);

    const values = sheet.getRange(target.rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0];
    email = String(values[map.Email] || "").trim().toLowerCase();
    const firebaseUid = String(values[map.Firebase_UID] || "").trim();

    if (!email || !firebaseUid) {
      throw new Error("This account is not linked to a Firebase identity.");
    }
  } finally {
    lock.releaseLock();
  }

  // Send first. If Firebase rejects the request, preserve the user's sessions.
  sendFirebasePasswordResetEmail_(email);

  const updateLock = LockService.getScriptLock();
  updateLock.waitLock(10000);

  try {
    const latestActor = assertActor_(actor);
    const latestTarget = getUserById_(targetUserId);

    if (!latestTarget || latestTarget.userId !== target.userId) {
      throw new Error("Target account changed during password reset. Please retry.");
    }
    assertCanManageExistingAccount_(latestActor, latestTarget);

    revokeUserSessionsUnlocked_(latestTarget.userId);
    const sheet = getUsersSheet_();
    const map = getHeaderMap_(sheet);
    sheet.getRange(latestTarget.rowNumber, map.Updated_At + 1).setValue(new Date());
  } finally {
    updateLock.releaseLock();
  }

  writeAuditLog_(
    currentActor.userId,
    currentActor.role,
    "SEND_FIREBASE_PASSWORD_RESET",
    "USER",
    target.userId,
    { employeeId: target.employeeId, sessionsRevoked: true }
  );

  return {
    ok: true,
    message: "Firebase password-reset email sent. The user's STIKI sessions were revoked."
  };
}

function assertCanManageExistingAccount_(actor, target) {
  if (
    target.role === APP_CONFIG.ROLES.DEVELOPER &&
    actor.role !== APP_CONFIG.ROLES.DEVELOPER
  ) {
    throw new Error("Developer accounts are protected.");
  }

  if (
    actor.role === APP_CONFIG.ROLES.ADMIN &&
    target.role !== APP_CONFIG.ROLES.EMPLOYEE
  ) {
    throw new Error("Administrators can only manage employee accounts.");
  }

  if (![APP_CONFIG.ROLES.DEVELOPER, APP_CONFIG.ROLES.ADMIN].includes(actor.role)) {
    throw new Error("You are not authorized to manage user accounts.");
  }
}
