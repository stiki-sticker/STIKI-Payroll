/**
 * STIKI Payroll - Firebase Account Provisioning
 *
 * Creates Firebase email/password identities through the Identity Toolkit
 * REST API. The API key is read only from Apps Script Script Properties.
 * New employees receive email-verification and password-reset messages.
 */

const FIREBASE_PROVISIONING_CONFIG = Object.freeze({
  SIGN_UP_URL: "https://identitytoolkit.googleapis.com/v1/accounts:signUp",
  SEND_OOB_URL: "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode",
  DELETE_URL: "https://identitytoolkit.googleapis.com/v1/accounts:delete"
});

function getFirebaseProvisioningApiKey_() {
  const key = PropertiesService.getScriptProperties()
    .getProperty("FIREBASE_WEB_API_KEY");

  if (!key) {
    throw new Error(
      "Firebase provisioning is not configured. Add FIREBASE_WEB_API_KEY to Apps Script Script Properties."
    );
  }

  return key;
}

function firebaseRequest_(url, payload) {
  let response;

  try {
    response = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (error) {
    console.error("Firebase request failed: " + String(error));
    throw new Error("Firebase is temporarily unavailable. Please try again.");
  }

  let result = {};
  try {
    result = JSON.parse(response.getContentText() || "{}");
  } catch (error) {
    throw new Error("Firebase returned an invalid response.");
  }

  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    const providerMessage = String(
      result && result.error && result.error.message || ""
    );

    if (providerMessage.includes("EMAIL_EXISTS")) {
      throw new Error("A Firebase account already exists for this employee email.");
    }
    if (providerMessage.includes("INVALID_EMAIL")) {
      throw new Error("The employee email address is not valid.");
    }
    if (providerMessage.includes("OPERATION_NOT_ALLOWED")) {
      throw new Error("Firebase Email/Password sign-in is not enabled for this project.");
    }

    console.error("Firebase API rejected a provisioning request: " + providerMessage);
    throw new Error("Firebase could not complete account provisioning.");
  }

  return result;
}

function createFirebaseIdentity_(email) {
  const apiKey = getFirebaseProvisioningApiKey_();
  const generatedPassword = Utilities.getUuid() + "aA9!";

  const result = firebaseRequest_(
    FIREBASE_PROVISIONING_CONFIG.SIGN_UP_URL +
      "?key=" + encodeURIComponent(apiKey),
    {
      email: String(email).trim().toLowerCase(),
      password: generatedPassword,
      returnSecureToken: true
    }
  );

  if (!result.localId || !result.idToken) {
    throw new Error("Firebase did not return a complete new account identity.");
  }

  return {
    uid: String(result.localId),
    idToken: String(result.idToken)
  };
}

function sendFirebaseVerificationEmail_(idToken) {
  return firebaseRequest_(
    FIREBASE_PROVISIONING_CONFIG.SEND_OOB_URL +
      "?key=" + encodeURIComponent(getFirebaseProvisioningApiKey_()),
    {
      requestType: "VERIFY_EMAIL",
      idToken: idToken
    }
  );
}

function sendFirebasePasswordResetEmail_(email) {
  return firebaseRequest_(
    FIREBASE_PROVISIONING_CONFIG.SEND_OOB_URL +
      "?key=" + encodeURIComponent(getFirebaseProvisioningApiKey_()),
    {
      requestType: "PASSWORD_RESET",
      email: String(email).trim().toLowerCase()
    }
  );
}

function deleteFirebaseIdentity_(idToken) {
  if (!idToken) return false;

  try {
    firebaseRequest_(
      FIREBASE_PROVISIONING_CONFIG.DELETE_URL +
        "?key=" + encodeURIComponent(getFirebaseProvisioningApiKey_()),
      { idToken: idToken }
    );
    return true;
  } catch (error) {
    console.error("Firebase account rollback failed: " + String(error));
    return false;
  }
}

/**
 * Returns exactly one active employee and a valid registered email.
 */
function getEmployeeForProvisioning_(employeeId) {
  const target = normalizeEmployeeId_(employeeId);
  if (!target) throw new Error("Employee ID is required.");

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "Email", "Status"]);

  const values = sheet.getDataRange().getValues();
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    if (normalizeEmployeeId_(values[i][map.Employee_ID]) === target) {
      matches.push(values[i]);
    }
  }

  if (matches.length !== 1) {
    throw new Error(
      matches.length ? "Duplicate employee records found. Resolve them before provisioning an account."
        : "Employee record does not exist."
    );
  }

  const employee = matches[0];
  const email = String(employee[map.Email] || "").trim().toLowerCase();
  const status = normalizeStatus_(employee[map.Status]);

  if (status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE) {
    throw new Error("Only active employees can receive STIKI accounts.");
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("The employee record must contain a valid email address.");
  }

  return { employeeId: target, email: email };
}
