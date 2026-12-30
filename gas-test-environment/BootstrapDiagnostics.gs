
/**
 * STIKI Payroll - Read-only Bootstrap Diagnostic
 */

function diagnoseDeveloperBootstrapConfig() {
  var properties = PropertiesService.getScriptProperties();

  var uid = properties.getProperty("STIKI_DEVELOPER_FIREBASE_UID");
  var email = properties.getProperty("STIKI_DEVELOPER_EMAIL");
  var employeeId = properties.getProperty("STIKI_DEVELOPER_EMPLOYEE_ID");
  var enabled = properties.getProperty("STIKI_DEVELOPER_BOOTSTRAP_ENABLED");

  var report = {
    uidConfigured: Boolean(uid && uid.trim()),
    emailConfigured: Boolean(email && email.trim()),
    employeeIdConfigured: Boolean(employeeId && employeeId.trim()),
    bootstrapEnabled: enabled === "true",
    diagnostic: "Completed"
  };

  Logger.log(JSON.stringify(report));
  return report;
}
