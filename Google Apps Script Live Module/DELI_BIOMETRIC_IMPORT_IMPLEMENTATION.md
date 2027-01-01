# Deli Biometric Attendance Import — Implementation Notes

## Scope

This implementation adds a real Deli biometric attendance import to the Google Apps Script Live Module. It reuses the existing browser-side SheetJS parser and appends approved attendance events to the existing Attendance_Events ledger.

It does not write to the legacy Attendance sheet, payroll totals, employee records, biometric mappings, shifts, or schedules.

## Controlled workflow

1. An admin/developer uploads the three Deli reports and runs the existing preview.
2. The browser converts complete punch sequences into proposed TIME_IN, BREAK_START, BREAK_END, and TIME_OUT events.
3. The uploader submits a preview batch. The server validates the payload, stores the proposed events and source-row evidence, and calculates a server-side preview fingerprint. No attendance events are written.
4. A different admin/developer account opens the review queue and inspects the stored events, source file names, file fingerprints, raw source-cell evidence, and row references.
5. The reviewer approves or rejects the exact preview. Approval is tied to the stored fingerprint.
6. The approving account commits the approved batch. The server rechecks the fingerprint, current employee status, current effective-dated biometric mappings, event sequence, and duplicate events while holding the Apps Script lock.
7. Events are appended to Attendance_Events; batch rows, source provenance, and audit history are updated.

The uploader cannot approve their own batch. The approving account must also perform the commit.

## Files changed

- DeliBiometricImportApi.gs — batch lifecycle, validation, approval, commit, duplicate protection, schema preflight/migration.
- DeliBiometricImportApiTests.gs — read-only unit tests for payload validation and deterministic request IDs.
- Api.gs — registers the six Deli import API actions.
- Config.gs — declares the new import-ledger sheets and attendance provenance columns.
- AttendanceApi.gs — exposes import provenance metadata in attendance event history.
- Client.html — connects the existing Deli preview to batch submission, independent review, approval, rejection, evidence inspection, and commit.
- cloudflare-worker/worker.js — exposes the six Deli actions through the Cloudflare API gateway and allows larger Deli evidence payloads (up to 5 MiB); other actions retain the 64 KiB request limit.

## New sheets and columns

### Attendance_Import_Batches

Stores the batch status, reporting period, device, source manifest, preview fingerprint, submitter, reviewer, commit actor, counts, and failure/reconciliation information.

### Attendance_Import_Batch_Rows

Stores each proposed attendance event, deterministic request ID, source report and sheet row, raw source evidence, review status, and resulting event ID.

### Attendance_Events additions

The existing columns remain in place. The following columns are appended:

- Import_Batch_ID
- Source_File_Name
- Source_File_SHA256
- Source_Sheet
- Source_Row
- Source_Evidence_JSON

Existing personal attendance events remain compatible and leave these additional fields blank.

## Duplicate protection

Each Deli event receives a deterministic request ID derived from device, employee, work date, event type, event timestamp, source file fingerprint, source sheet, and source row.

At commit, the server checks both:
- Existing Request_ID.
- Existing semantic event identity: employee, event type, exact event timestamp, and device.

Duplicates are skipped and recorded as DUPLICATE in the batch-row ledger. They are not appended to Attendance_Events.

## Safety and rollback

- Server authorization uses the existing requireAdminOrDeveloper_ helper.
- The reviewer must be different from the uploader.
- The preview fingerprint is rebuilt from the stored batch and row data before approval and again before commit.
- Employee and biometric mapping eligibility is revalidated at approval and commit.
- Event writes, batch state, row results, and audit evidence are processed under LockService.getScriptLock().
- If a commit fails, appended event rows are removed and the batch returns to its approved state. If rollback itself fails, the batch is marked RECONCILIATION_REQUIRED and further commits are blocked.

## Source evidence limitation

The browser calculates SHA-256 fingerprints for the three local files. The server stores those fingerprints, file names/sizes, source sheet/row references, and raw punch-cell values used to create each event.

The Apps Script HTML interface calls `google.script.run` directly; it does not route through GitHub Pages or the Cloudflare Worker. The Worker change keeps the separate PWA/API gateway action allowlist in sync for clients that use that gateway. A test of the Apps Script HTML interface therefore validates the Apps Script API path; a separate Worker test is only needed for gateway-based clients.

The original workbook binaries are not uploaded or archived by this implementation. Therefore the server cannot independently recompute a file hash from a stored original workbook. If long-term custody of the original files is required, a controlled Drive evidence-upload step should be added before production rollout.

## Deployment and test procedure

1. Back up the intended test spreadsheet.
2. Copy the complete contents of the changed .gs files into the corresponding Google Apps Script project files. The new .gs files must be added as new project files.
3. Run checkDeliBiometricImportSchema() first. It is read-only.
4. If the check reports missing schema, run ensureDeliBiometricImportSchema() manually. It only creates the two import-ledger sheets and appends missing provenance columns; it does not run setupDatabase().
5. Run runDeliBiometricImportUnitTests(). These are pure validation tests and do not write to Sheets.
6. Test with two distinct authorized accounts:
   - Account A uploads and submits a batch.
   - Account A must be blocked from approving it.
   - Account B (admin/developer) inspects the event/source evidence and approves.
   - Account B commits.
7. Re-submit the same source file and confirm duplicate events are skipped.
8. Modify a stored preview row in the test spreadsheet and confirm approval/commit is blocked by the fingerprint check.
9. Test invalid mapping, inactive employee, incomplete punches, invalid sequence, and overnight shift cases.
10. Only after test-spreadsheet integration checks pass should the changes be considered for the live Apps Script module.

## Validation status

- JavaScript syntax checks: passed for all changed JavaScript files and the Deli page script section.
- Pure payload validation unit tests: 12 passed using a mocked Apps Script utility environment.
- Google Apps Script runtime tests: not run.
- Spreadsheet-backed integration tests: not run.
- Production deployment: not performed.
