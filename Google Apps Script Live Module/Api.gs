/**
 * STIKI Payroll - Application Entry Point
 *
 * Frontend: Google Apps Script HTML Service
 * Client/server communication: google.script.run
 * External API: Cloudflare Worker -> Google Apps Script
 * Authentication: Firebase Authentication / STIKI User ID
 * Authorization: STIKI Users and Sessions sheets
 * Database: Google Sheets
 *
 * Existing diagnostic frontend is preserved.
 * HTTP API requests require the Cloudflare bridge secret.
 */


/**
 * Serves the existing STIKI diagnostic application.
 */
function doGet() {
  const template = HtmlService.createTemplateFromFile("Index");

  return template.evaluate()
    .setTitle("STIKI Payroll")
    .addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}


/**
 * Includes HTML partials in Index.html.
 */
function include(filename) {
  const allowedFiles = ["Styles", "Client"];

  if (!allowedFiles.includes(filename)) {
    throw new Error("Template file not allowed.");
  }

  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}


/**
 * Browser-to-server API bridge for the diagnostic frontend.
 */
function apiRequest(action, payload) {
  try {
    const requestAction = String(action || "").trim();

    const body = payload && typeof payload === "object"
      ? payload
      : {};

    return dispatchApiAction_(requestAction, body);

  } catch (error) {
    console.error(
      "STIKI bridge error: " +
      (error && error.stack ? error.stack : String(error))
    );

    return {
      ok: false,
      error: error && error.message
        ? error.message
        : "Request could not be completed."
    };
  }
}


/**
 * Shared API action dispatcher.
 */
function dispatchApiAction_(action, body) {

  if (action === "health") {
    return {
      ok: true,
      application: APP_CONFIG.APP_NAME,
      status: "online",
      timestamp: new Date().toISOString(),
      databaseConfigured: Boolean(
        PropertiesService.getScriptProperties()
          .getProperty("DATABASE_SPREADSHEET_ID")
      )
    };
  }

  if (action === "firebaseLogin") {
    return firebaseLogin_(body.idToken);
  }

  if (action === "userIdLogin") {
    return loginWithStikiUserId_(
      body.userId,
      body.password
    );
  }

  if (action === "developerBootstrap") {
    return bootstrapDeveloperAccount_(body.idToken);
  }

  if (action === "validateSession") {
    const user = requireAuthenticatedUser_(body.sessionToken);

    return {
      ok: true,
      message: "Session is valid.",
      user: publicUserContext_(user)
    };
  }

  if (action === "logout") {
    return logoutUser_(body.sessionToken);
  }

  if (action === "listAuditLogs") {
    return handleAuditApiAction_(action, body);
  }

  // Effective-dated biometric device-to-employee mappings.
  const biometricMappingActions = [
    "listBiometricMappings",
    "listBiometricMappingEmployees",
    "saveBiometricMapping",
    "deactivateBiometricMapping"
  ];

  if (biometricMappingActions.includes(action)) {
    return handleBiometricMappingApiAction_(action, body);
  }

  // Approved Deli biometric import batches: submit, review, approve and commit.
  const deliAttendanceImportActions = [
    "createDeliAttendanceImportBatch",
    "listDeliAttendanceImportBatches",
    "getDeliAttendanceImportBatch",
    "approveDeliAttendanceImportBatch",
    "rejectDeliAttendanceImportBatch",
    "commitDeliAttendanceImportBatch"
  ];

  if (deliAttendanceImportActions.includes(action)) {
    return handleDeliBiometricImportApiAction_(action, body);
  }

  // Attendance events and employee attendance history.
  const attendanceActions = [
    "recordAttendanceEvent",
    "getAttendanceStatus",
    "listAttendanceEvents"
  ];

  if (attendanceActions.includes(action)) {
    return handleAttendanceApiAction_(action, body);
  }

  // Append-only administrator decisions for imported attendance exceptions.
  const attendanceImportExceptionActions = [
    "listAttendanceImportExceptions",
    "resolveAttendanceImportException"
  ];

  if (attendanceImportExceptionActions.includes(action)) {
    return handleAttendanceImportExceptionsApiAction_(action, body);
  }

  // Business-level operating schedule settings.
  const businessSettingsActions = [
    "getBusinessOperatingSchedule",
    "saveBusinessOperatingSchedule"
  ];

  if (businessSettingsActions.includes(action)) {
    return handleBusinessSettingsApiAction_(action, body);
  }

  // Admin-managed holiday reference calendar.
  const holidaySettingsActions = [
    "listHolidays",
    "saveHoliday",
    "deactivateHoliday",
    "seedPhilippineHolidayCalendar"
  ];

  if (holidaySettingsActions.includes(action)) {
    return handleHolidaySettingsApiAction_(action, body);
  }

  // Shift definitions and employee assignments.
  const shiftActions = [
    "listShifts",
    "saveShift",
    "assignShift",
    "listShiftAssignments"
  ];

  if (shiftActions.includes(action)) {
    return handleShiftApiAction_(action, body);
  }

  // Dated employee schedules and weekly planner data.
  const workScheduleActions = [
    "listWorkSchedules",
    "saveWorkSchedule",
    "bulkSaveWorkSchedule"
  ];

  if (workScheduleActions.includes(action)) {
    return handleWorkScheduleApiAction_(action, body);
  }

  // Archive administration and history.
  const archiveActions = [
    "getArchiveStatus",
    "runArchiveNow"
  ];

  if (archiveActions.includes(action)) {
    return handleArchiveApiAction_(action, body);
  }

  // Employee directory and employee onboarding.
  const employeeActions = [
    "listEmployees",
    "getEmployeeFormOptions",
    "createEmployee",
    "getEmployeeForEdit",
    "updateEmployee",
    "previewEmployeeRoster",
    "commitEmployeeRoster"
  ];

  if (employeeActions.includes(action)) {
    return handleEmployeeApiAction_(action, body);
  }

  // Read-only authorization for pending Firebase identity verification.
  if (action === "authorizeFirebaseIdentityVerification") {
    return handleAccountDeletionVerificationApiAction_(action, body);
  }

  // Append-only audit evidence for a verified Phase 4C Firebase lookup.
  if (action === "recordFirebaseIdentityVerificationEvidence") {
    return handleFirebaseVerificationEvidenceApiAction_(action, body);
  }

  // Existing account-management routes.
  const accountActions = [
    "listUserAccounts",
    "createUserAccount",
    "resetUserPassword",
    "setUserStatus",
    "setEmployeeEditPermission"
  ];

  if (accountActions.includes(action)) {
    return handleAccountApiAction_(action, body);
  }

  throw new Error("Action not available.");
}


/**
 * HTTP API entry point.
 *
 * Only Cloudflare Worker requests with the correct
 * STIKI_API_BRIDGE_SECRET can access this endpoint.
 */
function doPost(e) {
  let body = {};

  try {
    body = e && e.postData && e.postData.contents
      ? JSON.parse(e.postData.contents)
      : {};

  } catch (error) {
    return jsonResponse_({
      ok: false,
      error: "Invalid JSON request."
    });
  }

  try {
    verifyWorkerBridge_(body);

    delete body.bridgeSecret;

    const action = String(body.action || "").trim();

    return jsonResponse_(
      dispatchApiAction_(action, body)
    );

  } catch (error) {
    console.error(
      "STIKI API error: " +
      (error && error.stack ? error.stack : String(error))
    );

    return jsonResponse_({
      ok: false,
      error: error && error.message
        ? error.message
        : "Request could not be completed."
    });
  }
}


/**
 * Verifies the private Cloudflare-to-GAS shared secret.
 */
function verifyWorkerBridge_(body) {
  const expectedSecret = PropertiesService
    .getScriptProperties()
    .getProperty("STIKI_API_BRIDGE_SECRET");

  if (!expectedSecret) {
    throw new Error("API bridge is not configured.");
  }

  const suppliedSecret = String(
    body && body.bridgeSecret
      ? body.bridgeSecret
      : ""
  );

  if (!suppliedSecret || suppliedSecret !== expectedSecret) {
    throw new Error("Unauthorized API request.");
  }

  return true;
}


/**
 * Exposes approved user information, including employee profile.
 */
function publicUserContext_(user) {
  if (!user) {
    throw new Error(
      "Authenticated user context is unavailable."
    );
  }

  const profile = getEmployeeProfile_(user.employeeId);

  return {
    userId: String(user.userId || ""),
    employeeId: String(user.employeeId || ""),

    name: profile.name,
    fullName: profile.name,

    positionId: profile.positionId,
    positionTitle: profile.positionTitle,

    role: String(user.role || "").trim().toUpperCase(),

    mustChangePassword:
      user.mustChangePassword === true
  };
}


/**
 * Retrieves safe employee profile information.
 *
 * Employees sheet:
 * Employee_ID
 * First_Name
 * Middle_Name
 * Last_Name
 * Position_ID
 *
 * Positions sheet:
 * Position_ID
 * Position_Title
 */
function getEmployeeProfile_(employeeId) {
  const target = String(employeeId || "").trim();

  if (!target) {
    return {
      name: "",
      positionId: "",
      positionTitle: ""
    };
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Employee_ID",
    "First_Name",
    "Middle_Name",
    "Last_Name",
    "Position_ID"
  ]);

  const values = sheet.getDataRange().getValues();
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    if (
      String(values[i][map.Employee_ID] || "").trim() === target
    ) {
      matches.push(values[i]);
    }
  }

  if (matches.length > 1) {
    throw new Error(
      "Duplicate Employee_ID records detected."
    );
  }

  if (!matches.length) {
    return {
      name: "",
      positionId: "",
      positionTitle: ""
    };
  }

  const row = matches[0];

  const name = [
    row[map.First_Name],
    row[map.Middle_Name],
    row[map.Last_Name]
  ]
    .map(value => String(value || "").trim())
    .filter(Boolean)
    .join(" ");

  const positionId = String(
    row[map.Position_ID] || ""
  ).trim();

  const positionTitle = getPositionTitle_(positionId);

  return {
    name: name,
    positionId: positionId,
    positionTitle: positionTitle
  };
}


/**
 * Resolves Position_ID to Position_Title.
 */
function getPositionTitle_(positionId) {
  const target = String(positionId || "").trim();

  if (!target) {
    return "";
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.POSITIONS);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, [
    "Position_ID",
    "Position_Title"
  ]);

  const values = sheet.getDataRange().getValues();
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    if (
      String(values[i][map.Position_ID] || "").trim() === target
    ) {
      matches.push(
        String(values[i][map.Position_Title] || "").trim()
      );
    }
  }

  if (matches.length > 1) {
    throw new Error(
      "Duplicate Position_ID records detected."
    );
  }

  return matches.length ? matches[0] : "";
}


/**
 * JSON response helper.
 */
function jsonResponse_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}


/**
 * Diagnostic helper.
 *
 * Does not create accounts or change database records.
 */
function testFrontendConfiguration() {
  const requiredFiles = [
    "Index",
    "Styles",
    "Client"
  ];

  const results = requiredFiles.map(function (filename) {
    try {
      HtmlService.createHtmlOutputFromFile(filename);

      return {
        file: filename,
        status: "FOUND"
      };

    } catch (error) {
      return {
        file: filename,
        status: "MISSING",
        error: error.message
      };
    }
  });

  const properties = PropertiesService.getScriptProperties();

  const report = {
    application: APP_CONFIG.APP_NAME,
    frontendFiles: results,

    databaseConfigured: Boolean(
      properties.getProperty("DATABASE_SPREADSHEET_ID")
    ),

    firebaseApiKeyConfigured: Boolean(
      properties.getProperty("FIREBASE_WEB_API_KEY")
    ),

    apiBridgeSecretConfigured: Boolean(
      properties.getProperty("STIKI_API_BRIDGE_SECRET")
    ),

    diagnostic: "Completed"
  };

  console.log(JSON.stringify(report, null, 2));

  return report;
}
