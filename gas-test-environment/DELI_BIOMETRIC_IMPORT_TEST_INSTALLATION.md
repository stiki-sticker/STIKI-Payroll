# Deli Biometric Import — Test Environment Installation

## Purpose

This branch integrates the reviewed Deli biometric importer into the existing test-environment Apps Script source while preserving the richer development preview and exception-reconciliation logic.

This is a test-environment package. It is not a production deployment and it does not contain a production spreadsheet ID.

## Complete Apps Script file replacements

Copy the complete contents of these repository files into the matching Google Apps Script project files:

| Apps Script project file | Repository file | Action |
| --- | --- | --- |
| `Api.gs` | `gas-test-environment/Api.gs` | Replace complete file |
| `AttendanceApi.gs` | `gas-test-environment/AttendanceApi.gs` | Replace complete file |
| `Config.gs` | `gas-test-environment/Config.gs` | Replace complete file |
| `DeliBiometricImportApi.gs` | `gas-test-environment/DeliBiometricImportApi.gs` | Create new file |
| `DeliBiometricImportApiTests.gs` | `gas-test-environment/DeliBiometricImportApiTests.gs` | Create new file |
| `Client.html` | `gas-test-environment/Client.html` | Replace complete file |

Do not paste fragments into existing files. Use the complete file contents from this branch.

### HTML entry-point note

The Apps Script templates `GASIndex.html` and `Index.html` in this folder both include the `Client` partial. The new importer UI is therefore in `Client.html`. Leave the two template files unchanged. `GASClient.html` is not the partial referenced by those templates.

The Apps Script HTML interface calls `google.script.run` directly. It does not use GitHub Pages or the Cloudflare Worker for these browser-to-server calls.

## Files deliberately not replaced

Keep the existing test-environment versions of:

- `Database.gs`
- `Authorization.gs`
- `User.gs`
- `login.gs`
- `Audit.gs`
- `BiometricMappingApi.gs`
- `WorkScheduleApi.gs`
- `ShiftApi.gs`
- `HolidaySettingsApi.gs`
- `BusinessSettingsApi.gs)

The importer uses the existing authorization, employee, biometric mapping, schedule, database, and audit infrastructure. A lock-aware `appendAuditLogLocked_()` helper is included in `DeliBiometricImportApi.gs`; it writes audit rows without reacquiring the script lock already held by the import transaction.

## Test spreadsheet safety

1. Confirm in the **test Apps Script project's Script Properties** that `DATABASE_SPREADSHEET_ID` points to the test spreadsheet.
2. Do not copy or set the production spreadsheet ID from the Live Module.
3. Back up the test spreadsheet before any schema change.
4. Do not run `setupDatabase()` for this importer installation.

## Schema preflight and installation

Run these from the Apps Script editor in the test project:

1. `checkDeliBiometricImportSchema()` — read-only. It reports whether the two import-ledger sheets and the attendance provenance columns are present.
2. `runDeliBiometricImportUnitTests()` — read-only pure validation tests.
3. If the preflight reports missing Deli import schema elements, run `ensureDeliBiometricImportSchema()` once. This is the explicit, idempotent Deli schema migration; it creates the two import-ledger sheets and adds only the missing provenance columns to `Attendance_Events`.
4. Run `checkDeliBiometricImportSchema()` again and confirm it passes.
5. Deploy a new test Apps Script web-app version so the test URL serves the updated code.

Do not run the schema migration against the production spreadsheet.

## Two-account workflow test

Use two distinct authorized admin/developer accounts:

1. Account A parses the three Deli reports and submits a preview.
2. Confirm the batch appears as `PENDING_REVIEW` and that `Attendance_Events` has not gained rows from this submission.
3. Account A attempts to approve its own batch. The server must reject this.
4. Account B opens the review queue and inspects the batch, source-file fingerprints, source-row evidence, and proposed events.
5. Account B approves the batch.
6. Account B commits the approved batch.
7. Confirm new rows in `Attendance_Events`, source provenance columns, batch-row results, and audit entries.
8. Re-upload the same source files and confirm duplicate events are skipped and recorded as `DUPLICATE`, not appended again.

The approving account must also be the account that commits the batch.

## Required negative and integrity tests

- Change a stored preview/batch row after submission; approval or commit must fail the fingerprint check.
- Change or deactivate a biometric mapping between submission and commit; commit must be blocked.
- Make the mapped employee inactive; commit must be blocked.
- Test an incomplete or malformed punch sequence.
- Test invalid event transitions and non-increasing timestamps.
- Test an overnight shift and a sequence that crosses midnight.
- Test an unapproved exception and an exception approved as `ACCEPTED_WITH_EVIDENCE`.
- Test an import containing events already present in `Attendance_Events`.
- Confirm a failed commit rolls back appended events or marks the batch `RECONCILIATION_REQUIRED` if rollback itself fails.

## Limits and evidence custody

- Each Deli source workbook is limited to 15 MB.
- The importer limits a submitted batch to 500 events. Split larger reporting periods into smaller batches.
- The current test preview limits the visible/reviewable employee-day table to 1,500 rows; larger previews must be split before submission.
- The browser calculates the three source-file SHA-256 fingerprints. The server stores the hashes, file names/sizes, source sheet/row references, and raw source-cell evidence.
- Original XLS/XLSX workbook binaries are not archived by this implementation. The stored hash is therefore a client-calculated fingerprint, not a server-recomputed hash of an archived workbook.

## Validation already completed on this branch

- JavaScript syntax checks passed for the six changed Apps Script/HTML files.
- All 12 pure Deli payload-validation unit tests passed in a mocked Apps Script utility environment.
- No Google Apps Script runtime tests or spreadsheet-backed integration tests have been run.
- No test spreadsheet writes or production spreadsheet writes have been performed by these source changes.
