/**
 * STIKI Payroll - Web API
 *
 * Public health check.
 * Firebase-authenticated STIKI login.
 * Restricted one-time Developer bootstrap.
 * STIKI session validation and logout.
 * Server-authorized account management.
 */

function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({
      ok: true,
      application: APP_CONFIG.APP_NAME,
      status: "online",
      timestamp: new Date().toISOString(),
      databaseConfigured: Boolean(
        PropertiesService.getScriptProperties()
          .getProperty("DATABASE_SPREADSHEET_ID")
      )
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let body = {};

  try {
    body = e && e.postData && e.postData.contents
      ? JSON.parse(e.postData.contents)
      : {};
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: "Invalid JSON request."
    });
  }

  try {
    const action = String(body.action || "").trim();

    if (action === "health") {
      return jsonResponse_({
        ok: true,
        application: APP_CONFIG.APP_NAME,
        status: "online",
        timestamp: new Date().toISOString()
      });
    }

    if (action === "firebaseLogin") {
      return jsonResponse_(firebaseLogin_(body.idToken));
    }

    if (action === "userIdLogin") {
      return jsonResponse_(loginWithStikiUserId_(body.userId, body.password));
    }

    if (action === "developerBootstrap") {
      return jsonResponse_(bootstrapDeveloperAccount_(body.idToken));
    }

    if (action === "validateSession") {
      const user = requireAuthenticatedUser_(body.sessionToken);

      return jsonResponse_({
        ok: true,
        message: "Session is valid.",
        user: publicUserContext_(user)
      });
    }

    if (action === "logout") {
      return jsonResponse_(logoutUser_(body.sessionToken));
    }

    if ([
      "listUserAccounts",
      "createUserAccount",
      "resetUserPassword",
      "setUserStatus"
    ].includes(action)) {
      return jsonResponse_(handleAccountApiAction_(action, body));
    }

    return jsonResponse_({
      ok: false,
      error: "Action not available."
    });

  } catch (err) {
    console.error("STIKI API error: " + String(err));

    return jsonResponse_({
      ok: false,
      error: err && err.message
        ? err.message
        : "Request could not be completed."
    });
  }
}

/**
 * Only expose safe account fields to the browser.
 * Never return password hashes, salts, or internal row data.
 */
function publicUserContext_(user) {
  if (!user) {
    throw new Error("Authenticated user context is unavailable.");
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
    mustChangePassword: user.mustChangePassword === true
  };
}

function jsonResponse_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}


/** Returns safe employee profile fields for an authenticated session. */
function getEmployeeProfile_(employeeId) {
  const target = String(employeeId || "").trim();
  if (!target) return { name: "", positionId: "", positionTitle: "" };

  const sheet = getSheet_(APP_CONFIG.SHEETS.EMPLOYEES);
  const map = getHeaderMap_(sheet);
  requireColumns_(map, ["Employee_ID", "First_Name", "Middle_Name", "Last_Name", "Position_ID"]);

  const values = sheet.getDataRange().getValues();
  const matches = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][map.Employee_ID] || "").trim() === target) matches.push(values[i]);
  }
  if (matches.length > 1) throw new Error("Duplicate Employee_ID records detected.");
  if (!matches.length) return { name: "", positionId: "", positionTitle: "" };

  const row = matches[0];
  const name = [row[map.First_Name], row[map.Middle_Name], row[map.Last_Name]]
    .map(value => String(value || "").trim()).filter(Boolean).join(" ");
  const positionId = String(row[map.Position_ID] || "").trim();
  return { name: name, positionId: positionId, positionTitle: getPositionTitle_(positionId) };
}
