# Deli Biometric Attendance Import — Live Module Migration Notes

## Scope

This implementation migrates the already-developed Deli biometric importer into the actual Google Apps Script Live Module. The copied/test environment is the development reference, not the destination for this migration.

It reuses the existing browser-side SheetJS parser and appends approved attendance events to the existing `Attendance_Events` ledger. It does not write to the legacy `Attendance` sheet, payroll totals, employee records, biometric mappings, shifts, or schedules.

## Controlled workflow

1. An admin/developer uploads the three Deli reports and runs the existing preview.
2. The browser converts complete punch sequences into proposed `TIME_IN`, `BREAK_START`, `BREAK_END`, and `TIME_OUT` events.
3. The uploader submits a preview batch. The server validates the payload, stores proposed events and source-row evidence, and calculates a server-side preview fingerprint. No attendance events are written.
4. A different admin/developer account opens the review queue and inspects stored events, source file names, file fingerprints, raw source-cell evidence, and row references.
5. The reviewer approves or rejects the exact preview. Approval is tied to the stored fingerprint.
6. The approving account commits the approved batch. The server rechecks the fingerprint, current employee status, current effective-dated biometric mappings, event sequence, and duplicate events while holding the Apps Script lock.
7. Events are appended to `Attendance_Events`; batch rows, source provenance, and audit history are updated.

The uploader cannot approve their own batch. The approving account must also perform the commit.

## Files changed

- `DeliBiometricImportApi.gs` — batch lifecycle, validation, approval, commit, duplicate protection, schema preflight/migration.
- `DeliBiometricImportApiTests.gs` — read-only unit tests for payload validation and deterministic request IDs.
- `Api.gs` — registers the six Deli import API actions.
- `Config.gs` — declares the new import-ledger sheets and attendance provenance columns.
- `AttendanceApi.gs` — exposes import provenance metadata in attendance event history.
- `Client.html` — connects the existing Deli preview to batch submission, independent review, approval, rejection, evidence inspection, and commit.
- `Audit.gs` — provides the shared lock-aware `appendAuditLogLocked_()` helper used by attendance and Deli import transactions.
- `cloudflare-worker/worker.js` — exposes the six Deli actions through the Cloudflare API gateway and allows larger Deli evidence payloads (up to 5 MiB); other actions retain the 64 KiB request limit.

## New sheets and columns

### `Attendance_Import_Batches`

Stores batch status, reporting period, device, source manifest, preview fingerprint, submitter, reviewer, commit actor, counts, and failure/reconciliation information.

### `Attendance_Import_Batch_Rows`

Stores each proposed attendance event, deterministic request ID, source report and sheet row, raw source evidence, review status, and resulting event ID.

### `Attendance_Events` additions

The existing columns remain in place. The following columns are appended:

- `Import_Batch_ID`
- `Source_File_Name`
- `Source_File_SHA256`
- `Source_Sheet`
- `Source_Row`
- `Source_Evidence_JSON`

Existing personal attendance events remain compatible and leave these additional fields blank.

## Duplicate protection

Each Deli event receives a deterministic request ID derived from device, employee, work date, event type, event timestamp, source file fingerprint, source sheet, and source row.

At commit, the server checks both:
- Existing `Request_ID`.
- Existing semantic event identity: employee, event type, exact event timestamp, and device.

Duplicates are skipped and recorded as `DUPLICATE` in the batch-row ledger. They are not appended to `Attendance_Events`.

## Safety and rollback

- Server authorization uses the existing `requireAdminOrDeveloper_()` helper.
- The reviewer must be different from the uploader.
- The preview fingerprint is rebuilt from stored batch and row data before approval and again before commit.
- Employee and biometric mapping eligibility is revalidated at submission, approval, and commit.
- Event writes, batch state, row results, and audit evidence are processed under `LockService.getScriptLock()`.
- The importer uses the shared lock-aware audit helper in `Audit.gs`; there is one global definition, avoiding duplicate Apps Script global function declarations.
- If a commit fails, appended event rows are removed and the batch returns to its approved state. If rollback itself fails, the batch is marked `RECONCILIATION_REQUIRED` and further commits are blocked.
- The Deli schema migration verifies the existing core `Attendance_Events` headers before appending provenance columns.
- `ensureDeliBiometricImportSchema()` verifies that `DATABASE_SPREADSHEET_ID` and the opened spreadsheet ID both match the approved production spreadsheet ID before any schema writes.

## Source evidence limitation

The browser calculates SHA-256 fingerprints for the three local files. The server stores those fingerprints, file names/sizes, source sheet/row references, and raw punch-cell values used to create each event.

The Apps Script HTML interface calls `google.script.run` directly; it does not route through GitHub Pages or the Cloudflare Worker. The Worker change keeps the separate PWA/API gateway action allowlist in sync for clients that use that gateway. A test of the Apps Script HTML interface validates the Apps Script API path; a separate Worker test is only needed for gateway-based clients.

The original workbook binaries are not uploaded or archived by this implementation. Therefore the server cannot independently recompute a file hash from a stored original workbook. If long-term custody of the original files is required, a controlled Drive evidence-upload step should be added before production rollout.

## Live integration and deployment procedure

1. Confirm the exact Google Apps Script Live Module project and verify its `DATABASE_SPREADSHEET_ID` points to the approved production spreadsheet.
2. Back up the production spreadsheet and record the currently deployed Apps Script version and Cloudflare Worker version.
3. Integrate the complete source files from this migration branch into the live Apps Script project. Do not copy files from the test-environment branch as a new development step; the test environment is the reference implementation.
4. Run `checkDeliBiometricImportSchema()` and `previewProductionEmployeeEmploymentSchemaMigration()` first. Both are read-only.
5. If the Deli schema is incomplete, run `ensureDeliBiometricImportSchema()` only after confirming the production target and approving the schema extension. It is target-guarded and does not run `setupDatabase()`.
6. If employee employment headers are missing, run `applyProductionEmployeeEmploymentSchemaMigration()` only after reviewing its read-only preview and confirming the same production spreadsheet target.
7. Run `runDeliBiometricImportUnitTests()`. These pure validation tests do not write to Sheets.
8. Deploy a new Apps Script version and update the Cloudflare Worker only when the corresponding gateway source is approved for deployment.
9. Validate the real import workflow with two distinct authorized admin/developer accounts and an explicitly approved validation dataset: uploader submits; uploader is blocked from approval; reviewer inspects evidence and approves; reviewer commits; verify `Attendance_Events`, both import ledger sheets, and `Audit_Logs`.
10. Re-submit the same source data and verify duplicates are skipped. Also verify tamper detection, mapping/employee status changes, invalid sequences, and overnight shifts before treating the feature as production-ready.

Do not run `setupDatabase()`. Do not run any schema-writing function until the production spreadsheet backup and target ID have been verified. No production schema migration, attendance import, Apps Script deployment, or Worker deployment has been performed by this source-code migration.

## Validation status

- Earlier static JavaScript syntax checks passed for the Deli importer and changed Apps Script/Worker files before the final dependency-review adjustments.
- 12 pure Deli payload-validation unit tests passed in a mocked Apps Script utility environment.
- Final source review removed a duplicate global `appendAuditLogLocked_()` definition and tightened the Deli schema migration guard.
- No Google Apps Script runtime or spreadsheet-backed integration tests have been run.
- No production spreadsheet writes or Apps Script deployment have been performed.