/**
 * STIKI Payroll - Archive Diagnostics
 *
 * Public diagnostic entry point for checking archive setup.
 * This file does not move, delete, or archive any records.
 */

/**
 * Run this function from the Apps Script editor to inspect archive setup.
 * Requires ArchiveService.gs to be present in the same Apps Script project.
 */
function checkArchiveStatus() {
  var status = getArchiveStatus_();
  Logger.log(JSON.stringify(status, null, 2));
  return status;
}
