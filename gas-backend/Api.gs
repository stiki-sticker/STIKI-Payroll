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

  return {
    userId: String(user.userId || ""),
    employeeId: String(user.employeeId || ""),
    role: String(user.role || "").trim().toUpperCase(),
    mustChangePassword: user.mustChangePassword === true
  };
}

function jsonResponse_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
