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


/**
 * Run this once manually from the Apps Script editor to grant the mail
 * permission required for branded employee invitations.
 */
function authorizeEmployeeInvitationEmail() {
  const remainingQuota = MailApp.getRemainingDailyQuota();
  Logger.log("Employee invitation email authorization is ready. Remaining recipient quota: " + remainingQuota);
  return { ok: true, remainingDailyQuota: remainingQuota };
}

/**
 * Reads the current employee profile and resolves its department and position
 * names for the onboarding invitation. No employee details are supplied by
 * the browser for this email.
 */
function getEmployeeInvitationDetails_(employeeId) {
  const employeeIdValue = normalizeEmployeeId_(employeeId);
  const employeeSheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const employeeMap = getHeaderMap_(employeeSheet);
  requireColumns_(employeeMap, [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Email",
    "Department_ID", "Position_ID", "Employment_Type"
  ]);

  const rows = employeeSheet.getDataRange().getValues();
  let employeeRow = null;
  for (let i = 1; i < rows.length; i++) {
    if (normalizeEmployeeId_(rows[i][employeeMap.Employee_ID]) !== employeeIdValue) continue;
    if (employeeRow) throw new Error("Duplicate employee records found for invitation.");
    employeeRow = rows[i];
  }
  if (!employeeRow) throw new Error("Employee record not found for invitation.");

  const departmentId = String(employeeRow[employeeMap.Department_ID] || "").trim();
  const positionId = String(employeeRow[employeeMap.Position_ID] || "").trim();

  const departmentSheet = getSheet_(APP_CONFIG.SHEETS.DEPARTMENTS);
  const departmentMap = getHeaderMap_(departmentSheet);
  requireColumns_(departmentMap, ["Department_ID", "Department_Name"]);
  const departmentRows = departmentSheet.getDataRange().getValues();
  let departmentName = "";
  for (let i = 1; i < departmentRows.length; i++) {
    if (String(departmentRows[i][departmentMap.Department_ID] || "").trim() === departmentId) {
      departmentName = String(departmentRows[i][departmentMap.Department_Name] || "").trim();
      break;
    }
  }

  const positionSheet = getSheet_(APP_CONFIG.SHEETS.POSITIONS);
  const positionMap = getHeaderMap_(positionSheet);
  requireColumns_(positionMap, ["Position_ID", "Position_Title", "Department_ID"]);
  const positionRows = positionSheet.getDataRange().getValues();
  let positionTitle = "";
  for (let i = 1; i < positionRows.length; i++) {
    if (
      String(positionRows[i][positionMap.Position_ID] || "").trim() === positionId &&
      String(positionRows[i][positionMap.Department_ID] || "").trim() === departmentId
    ) {
      positionTitle = String(positionRows[i][positionMap.Position_Title] || "").trim();
      break;
    }
  }

  if (!departmentName || !positionTitle) {
    throw new Error("The employee department or position could not be resolved for the invitation.");
  }

  const firstName = String(employeeRow[employeeMap.First_Name] || "").trim();
  const middleName = String(employeeRow[employeeMap.Middle_Name] || "").trim();
  const lastName = String(employeeRow[employeeMap.Last_Name] || "").trim();

  return {
    employeeId: employeeIdValue,
    fullName: [firstName, middleName, lastName].filter(Boolean).join(" "),
    firstName: firstName,
    email: String(employeeRow[employeeMap.Email] || "").trim().toLowerCase(),
    departmentName: departmentName,
    positionTitle: positionTitle,
    employmentType: String(employeeRow[employeeMap.Employment_Type] || "").trim().replace(/_/g, " ")
  };
}


/** Escapes text before inserting employee-controlled values into HTML email. */
function escapeInvitationHtml_(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


/**
 * Sends the additional STIKI-branded welcome email. Firebase's verification
 * and password-reset emails remain responsible for their secure action links.
 * Set STIKI_APP_URL in Script Properties to show the app access button.
 */
function sendBrandedEmployeeInvitation_(employeeId, userId) {
  const employee = getEmployeeInvitationDetails_(employeeId);
  if (!employee.email) throw new Error("Employee email is missing.");

  const appUrl = String(
    PropertiesService.getScriptProperties().getProperty("STIKI_APP_URL") || ""
  ).trim();

  if (appUrl && !/^https:\/\//i.test(appUrl)) {
    throw new Error("STIKI_APP_URL must be an HTTPS URL.");
  }

  const safeName = escapeInvitationHtml_(employee.fullName);
  const safeFirstName = escapeInvitationHtml_(employee.firstName || employee.fullName);
  const safeEmployeeId = escapeInvitationHtml_(employee.employeeId);
  const safeUserId = escapeInvitationHtml_(userId);
  const safeDepartment = escapeInvitationHtml_(employee.departmentName);
  const safePosition = escapeInvitationHtml_(employee.positionTitle);
  const safeEmploymentType = escapeInvitationHtml_(employee.employmentType || "Not specified");

  const appButton = appUrl
    ? '<p style="margin:28px 0;text-align:center"><a href="' +
      escapeInvitationHtml_(appUrl) +
      '" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:700">Open STIKI Payroll</a></p>'
    : '<p style="margin:22px 0;color:#555">Use the STIKI Payroll access link provided by your administrator.</p>';

  const htmlBody =
    '<div style="margin:0;padding:32px 12px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#171717">' +
      '<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden">' +
        '<div style="background:#111827;padding:26px 32px;text-align:center">' +
          '<div style="font-size:28px;line-height:1.2;font-weight:800;letter-spacing:2px;color:#ffffff">STIKI</div>' +
          '<div style="margin-top:5px;font-size:11px;letter-spacing:2px;color:#d1d5db">PAYROLL &amp; PEOPLE</div>' +
        '</div>' +
        '<div style="padding:32px">' +
          '<p style="margin:0 0 10px;color:#6b7280;font-size:12px;font-weight:700;letter-spacing:1px">EMPLOYEE ACCOUNT INVITATION</p>' +
          '<h1 style="margin:0 0 16px;font-size:24px;line-height:1.3">Welcome to STIKI, ' + safeFirstName + '!</h1>' +
          '<p style="margin:0 0 24px;color:#4b5563;line-height:1.65">Hello ' + safeName + ', your STIKI Payroll employee account has been created. Here are your employment and account details.</p>' +
          '<div style="border:1px solid #e5e7eb;border-radius:10px;padding:18px 20px;margin:0 0 24px">' +
            '<div style="font-size:12px;color:#6b7280;font-weight:700;letter-spacing:1px;margin-bottom:12px">YOUR EMPLOYMENT DETAILS</div>' +
            '<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px">' +
              '<tr><td style="padding:8px 0;color:#6b7280;width:42%">Employee ID</td><td style="padding:8px 0;font-weight:700">' + safeEmployeeId + '</td></tr>' +
              '<tr><td style="padding:8px 0;color:#6b7280">Department</td><td style="padding:8px 0;font-weight:700">' + safeDepartment + '</td></tr>' +
              '<tr><td style="padding:8px 0;color:#6b7280">Position</td><td style="padding:8px 0;font-weight:700">' + safePosition + '</td></tr>' +
              '<tr><td style="padding:8px 0;color:#6b7280">Employment type</td><td style="padding:8px 0;font-weight:700">' + safeEmploymentType + '</td></tr>' +
              '<tr><td style="padding:8px 0;color:#6b7280">STIKI User ID</td><td style="padding:8px 0;font-weight:700">' + safeUserId + '</td></tr>' +
            '</table>' +
          '</div>' +
          '<h2 style="margin:0 0 10px;font-size:17px">Activate your STIKI Payroll account</h2>' +
          '<ol style="margin:0;padding-left:21px;color:#4b5563;line-height:1.8">' +
            '<li><strong>Verify your email:</strong> Open the separate email from STIKI ADMIN titled &quot;Verify your email for stiki-payroll&quot; and click the verification link.</li>' +
            '<li><strong>Create your password:</strong> Open the separate email from STIKI Admin titled &quot;Reset your password for stiki-payroll&quot; and follow the link to create your personal password.</li>' +
            '<li><strong>Sign in:</strong> Return to STIKI Payroll and log in using the STIKI User ID shown above and your new password.</li>' +
          '</ol>' +
          appButton +
          '<p style="margin:24px 0 0;color:#6b7280;font-size:12px;line-height:1.6">For your security, never share your password or verification links. If you did not expect this invitation, contact your STIKI administrator.</p>' +
        '</div>' +
        '<div style="padding:18px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;text-align:center;color:#6b7280;font-size:12px">STIKI Payroll · People, shifts &amp; pay</div>' +
      '</div>' +
    '</div>';

  const textBody =
    "Welcome to STIKI, " + employee.fullName + "!\n\n" +
    "Your STIKI Payroll employee account has been created.\n\n" +
    "Employee ID: " + employee.employeeId + "\n" +
    "Department: " + employee.departmentName + "\n" +
    "Position: " + employee.positionTitle + "\n" +
    "Employment type: " + (employee.employmentType || "Not specified") + "\n" +
    "STIKI User ID: " + userId + "\n\n" +
    "To activate your STIKI Payroll account:\n" +
    "1. Verify your email: Open the separate email from STIKI ADMIN titled \"Verify your email for stiki-payroll\" and click the verification link.\n" +
    "2. Create your password: Open the separate email from STIKI Admin titled \"Reset your password for stiki-payroll\" and follow the link to create your personal password.\n" +
    "3. Sign in: Return to STIKI Payroll and log in using the STIKI User ID shown above and your new password.\n\n" +
    (appUrl ? "Open STIKI Payroll: " + appUrl + "\n\n" : "Use the STIKI Payroll access link provided by your administrator.\n\n") +
    "For your security, never share your password or verification links.\n\n" +
    "STIKI Payroll · People, shifts & pay";

  MailApp.sendEmail({
    to: employee.email,
    subject: "Welcome to STIKI Payroll — Your employee account",
    body: textBody,
    htmlBody: htmlBody,
    name: "STIKI Payroll"
  });

  return { sent: true, email: employee.email, employeeId: employee.employeeId };
}
