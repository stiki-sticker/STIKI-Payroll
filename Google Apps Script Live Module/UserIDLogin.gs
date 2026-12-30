/**
 * STIKI Payroll - User ID + Firebase Password Login
 *
 * Employees sign in with the numeric part of their STIKI User ID.
 * The linked Firebase email is resolved and used only on the server.
 * The browser receives a STIKI session, never the email or Firebase token.
 */

const STIKI_ID_LOGIN_CONFIG = Object.freeze({
  SIGN_IN_URL: "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword",
  GENERIC_CREDENTIAL_ERROR: "User ID or password is incorrect."
});

/**
 * Authenticates a user using the numeric part of STIKI-#### and password.
 * Accepts "0001" or "STIKI-0001". The prefix is added server-side.
 */
function loginWithStikiUserId_(userIdInput, password) {
  const userId = normalizeStikiLoginId_(userIdInput);

  if (typeof password !== "string" || password.length < 1 || password.length > 128) {
    throw new Error(STIKI_ID_LOGIN_CONFIG.GENERIC_CREDENTIAL_ERROR);
  }

  const account = getStikiLoginAccount_(userId);

  if (!account || account.status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
    throw new Error(STIKI_ID_LOGIN_CONFIG.GENERIC_CREDENTIAL_ERROR);
  }

  if (account.lockedUntil && account.lockedUntil.getTime() > Date.now()) {
    throw new Error("Too many unsuccessful attempts. Please wait 15 minutes before trying again.");
  }

  if (!account.email || !account.firebaseUid) {
    throw new Error("This STIKI account is not fully configured. Contact the system administrator.");
  }

  const apiKey = PropertiesService.getScriptProperties().getProperty("FIREBASE_WEB_API_KEY");
  if (!apiKey) throw new Error("Firebase configuration is missing.");

  let response;
  try {
    response = UrlFetchApp.fetch(
      STIKI_ID_LOGIN_CONFIG.SIGN_IN_URL + "?key=" + encodeURIComponent(apiKey),
      {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          email: account.email,
          password: password,
          returnSecureToken: true
        }),
        muteHttpExceptions: true
      }
    );
  } catch (error) {
    console.error("Firebase sign-in request failed: " + String(error));
    throw new Error("Authentication is temporarily unavailable. Please try again.");
  }

  let result = {};
  try {
    result = JSON.parse(response.getContentText() || "{}");
  } catch (error) {
    throw new Error("Authentication service returned an invalid response.");
  }

  if (response.getResponseCode() !== 200) {
    const firebaseError = String(result && result.error && result.error.message || "");
    recordStikiLoginFailure_(account.rowNumber);

    if (firebaseError === "TOO_MANY_ATTEMPTS_TRY_LATER" || firebaseError === "TOO_MANY_ATTEMPTS") {
      throw new Error("Too many unsuccessful attempts. Please wait before trying again.");
    }

    throw new Error(STIKI_ID_LOGIN_CONFIG.GENERIC_CREDENTIAL_ERROR);
  }

  if (!result.idToken || !result.localId || String(result.localId) !== account.firebaseUid) {
    recordStikiLoginFailure_(account.rowNumber);
    throw new Error(STIKI_ID_LOGIN_CONFIG.GENERIC_CREDENTIAL_ERROR);
  }

  // Independently validates token, verified email, Firebase UID, STIKI account,
  // linked Employee record, role, and account status; returns a STIKI session.
  const session = firebaseLogin_(result.idToken);
  clearStikiLoginFailures_(account.rowNumber);

  return session;
}

/** Converts a numeric login entry into the canonical STIKI-#### ID. */
function normalizeStikiLoginId_(value) {
  let input = String(value || "").trim().toUpperCase();
  if (input.indexOf("STIKI-") === 0) input = input.substring(6);

  if (!/^\d{1,12}$/.test(input)) {
    throw new Error(STIKI_ID_LOGIN_CONFIG.GENERIC_CREDENTIAL_ERROR);
  }

  return "STIKI-" + input.padStart(4, "0");
}

/** Reads authentication fields server-side; email is never returned to browser. */
function getStikiLoginAccount_(userId) {
  const sheet = getUsersSheet_();
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "User_ID", "Email", "Firebase_UID", "Status",
    "Failed_Login_Attempts", "Locked_Until"
  ]);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;

  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const matches = [];

  for (let i = 0; i < values.length; i++) {
    if (String(values[i][map.User_ID] || "").trim().toUpperCase() === userId) {
      matches.push({ rowNumber: i + 2, row: values[i] });
    }
  }

  if (matches.length !== 1) {
    if (matches.length > 1) console.error("Duplicate STIKI User_ID detected: " + userId);
    return null;
  }

  const match = matches[0];
  const lockedValue = match.row[map.Locked_Until];
  const lockedUntil = lockedValue ? new Date(lockedValue) : null;

  return {
    rowNumber: match.rowNumber,
    email: String(match.row[map.Email] || "").trim().toLowerCase(),
    firebaseUid: String(match.row[map.Firebase_UID] || "").trim(),
    status: normalizeStatus_(match.row[map.Status]),
    lockedUntil: lockedUntil && !isNaN(lockedUntil.getTime()) ? lockedUntil : null
  };
}

/** Applies the configured failed-login threshold and temporary lockout. */
function recordStikiLoginFailure_(rowNumber) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = getUsersSheet_();
    const map = getHeaderMap_(sheet);
    requireColumns_(map, ["Failed_Login_Attempts", "Locked_Until", "Updated_At"]);
    if (rowNumber < 2 || rowNumber > sheet.getLastRow()) return;

    const attemptsCell = sheet.getRange(rowNumber, map.Failed_Login_Attempts + 1);
    const attempts = Math.max(0, Number(attemptsCell.getValue()) || 0) + 1;
    attemptsCell.setValue(attempts);

    const maxAttempts = Number(APP_CONFIG.AUTH.MAX_LOGIN_ATTEMPTS) || 5;
    if (attempts >= maxAttempts) {
      const minutes = Number(APP_CONFIG.AUTH.LOCKOUT_MINUTES) || 15;
      sheet.getRange(rowNumber, map.Locked_Until + 1)
        .setValue(new Date(Date.now() + minutes * 60 * 1000));
    }

    sheet.getRange(rowNumber, map.Updated_At + 1).setValue(new Date());
  } finally {
    lock.releaseLock();
  }
}

/** Clears failed-login counters after a successful Firebase login. */
function clearStikiLoginFailures_(rowNumber) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = getUsersSheet_();
    const map = getHeaderMap_(sheet);
    requireColumns_(map, ["Failed_Login_Attempts", "Locked_Until", "Updated_At"]);
    if (rowNumber < 2 || rowNumber > sheet.getLastRow()) return;

    sheet.getRange(rowNumber, map.Failed_Login_Attempts + 1).setValue(0);
    sheet.getRange(rowNumber, map.Locked_Until + 1).clearContent();
    sheet.getRange(rowNumber, map.Updated_At + 1).setValue(new Date());
  } finally {
    lock.releaseLock();
  }
}
