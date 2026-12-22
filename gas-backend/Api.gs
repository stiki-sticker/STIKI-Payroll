
/**
 * STIKI Payroll - Web API
 *
 * Public health check.
 * Firebase-authenticated STIKI login.
 * Restricted one-time Developer bootstrap.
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

  // Parse request.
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

    // Public API health check.
    if (body.action === "health") {
      return jsonResponse_({
        ok: true,
        application: APP_CONFIG.APP_NAME,
        status: "online",
        timestamp: new Date().toISOString()
      });
    }

    // Firebase login for existing STIKI accounts.
    if (body.action === "firebaseLogin") {
      const result = firebaseLogin_(body.idToken);
      return jsonResponse_(result);
    }

    // Restricted one-time Developer account initialization.
    if (body.action === "developerBootstrap") {
      const result = bootstrapDeveloperAccount_(body.idToken);
      return jsonResponse_(result);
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
 * Standard JSON response.
 */
function jsonResponse_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
