# Apps Script Test Project Installation Checklist

This checklist applies only to the source snapshot on branch `codex/deli-importer-test-prep`. It is intended for manual installation into the existing Apps Script **test** project. It is not a deployment approval.

## Before editing

- [ ] Open the Apps Script project already associated with the test environment. Confirm its project identity; do not open the live/production project.
- [ ] Confirm the test project's current deployment and manifest settings. Do not change them during source installation.
- [ ] Confirm the existing test spreadsheet is the intended database:
  `13axSZNxRWtygG1XMpNw1WTfSYr0PsgO25aWurw4Gc8w`.
- [ ] Make a copy/export of the current test project's source before replacing files, so the current state can be restored.
- [ ] Do not run any setup, migration, archive, correction, or test-harness function during the paste operation.

## Source snapshot

Branch: `codex/deli-importer-test-prep`

Folder: `gas-test-environment/`

The folder contains 48 files: 43 Apps Script `.gs` files, 3 HTML files, and 2 Markdown handoff/checklist documents. Do not paste Markdown files into Apps Script.

### A. Runtime server-side files — install these

Create or replace each corresponding `.gs` file using the complete file content from the branch:

1. `Config.gs`
2. `Database.gs`
3. `Api.gs`
4. `Auth.gs`
5. `Authorization.gs`
6. `Audit.gs`
7. `Firebaselogin.gs`
8. `FirebaseAuth.gs`
9. `FirebaseProvisioning.gs`
10. `FirebaseAccountApi.gs`
11. `DeveloperBootstrap.gs`
12. `AccountApi.gs`
13. `EmployeesApi.gs`
14. `AttendanceApi.gs`
15. `AttendanceImportExceptionsApi.gs`
16. `BiometricMappingApi.gs`
17. `BusinessSettingsApi.gs`
18. `HolidaySettingsApi.gs`
19. `WorkScheduleApi.gs`
20. `ShiftApi.gs`
21. `User.gs`
22. `UserIdLogin.gs`
23. `RandomService.gs`
24. `FirebaseVerificationEvidenceApi.gs`
25. `login.gs`

These files provide the API entry points, authentication/authorization, employee and account services, attendance/import evidence, biometric mapping, schedules, holidays, audit and supporting services.

### B. Supporting diagnostics and archive services — install these too

These are part of the branch snapshot and support existing diagnostic/archive workflows. Add/replace them as complete files, but do not execute their functions just because they have been installed:

25. `BootstrapDiagnostics.gs`
26. `BiometricMappingDiagnostics.gs`
27. `BiometricMappingSetup.gs`
28. `ArchiveDiagnostics.gs`
29. `ArchivePreflight.gs`
30. `ArchiveService.gs`
31. `DeletedAccountsArchiveService.gs`
32. `AccountDeletionVerificationApi.gs`
33. `AccountDeletionPreDeletionAudit.gs`
34. `AccountDeletionReadinessAudit.gs`
35. `AccountDeletionPreparation.gs`
36. `AccountDeletionJobLinkDiagnostic.gs`
37. `AccountDeletionJobLinkCorrection.gs`

Archive services and account-deletion utilities can touch separate archive resources or external job links when their explicit functions are run. Do not run archive/correction/deletion-related functions during ordinary source installation.

### C. Test and one-time migration utilities — do not execute during installation

These files are included in the repository snapshot for controlled testing or separately planned migrations. They are not needed to serve the normal application UI/API unless a later reviewed workflow explicitly calls for them:

38. `AccountApiTests.gs`
39. `BiometricMappingFunctionalTests.gs`
40. `DeletedAccountsArchiveTestHarness.gs`
41. `AccountGenerationMigration.gs`
42. `UserIdMigration.gs`

They may be added to the test project if you want the project to mirror the repository completely, but keep their functions dormant. In particular, do not run migration/test harness functions against the shared test spreadsheet without a separate review of their exact behavior and data effects.

### D. HTML files — install these

Create or replace the HTML files with the exact names below (without adding `.html` twice):

- [ ] `Index.html`
- [ ] `Styles.html`
- [ ] `Client.html`

Use complete file contents. The client includes Firebase web SDK 13.5.1 and loads SheetJS 0.20.3 from its CDN when the XLS/XLSX importer is used.

## Recommended paste order

1. Preserve/export the existing test Apps Script project source.
2. Replace/add the 25 runtime server-side files in section A.
3. Replace/add the 13 support/diagnostic/archive files in section B.
4. Add the 5 controlled test/migration utility files in section C only if you intend to mirror the full repository snapshot. Otherwise leave them in GitHub and do not add them to the runtime project.
5. Replace/add the 3 HTML files in section D.
6. Save all files and resolve any editor syntax errors. Do not run setup or migration functions.
7. Configure Script Properties according to `MIGRATION_HANDOFF.md`.
8. Only after checking the exact database property value, run read-only diagnostics.

## Script Properties gate

Before opening the app, configure:

- `DATABASE_SPREADSHEET_ID` = the existing test spreadsheet ID above.
- `FIREBASE_WEB_API_KEY` = approved Firebase project's web API key.
- `STIKI_API_BRIDGE_SECRET` = exact matching value from the corresponding Cloudflare Worker.
- Optional/conditional developer bootstrap properties only when deliberately performing the one-time bootstrap:
  `STIKI_DEVELOPER_BOOTSTRAP_ENABLED`,
  `STIKI_DEVELOPER_FIREBASE_UID`,
  `STIKI_DEVELOPER_EMAIL`,
  `STIKI_DEVELOPER_EMPLOYEE_ID`.
- Optional `STIKI_APP_URL` = approved HTTPS app URL for branded invitation email.

Never place secret values in source code, this checklist, or GitHub.

## Read-only verification after installation

Use only read-only diagnostics first:

- `checkDatabaseSetup()` — inspect expected database sheets and headers; do not run `setupDatabase()`.
- `testFrontendConfiguration()` — inspect frontend file presence and whether key properties are configured.
- `inspectBiometricMappingsSheet()` — inspect the biometric mapping sheet if needed; do not run `setupBiometricMappingsSheet()` unless a read-only inspection confirms it is missing and a separate repair is approved.
- `diagnoseDeveloperBootstrapConfig()` — read-only configuration inspection; keep bootstrap disabled unless separately authorized.

A diagnostic saying that a property is configured does not prove that its value points to the correct spreadsheet or that the external Worker secret matches. Confirm the configured values directly in Script Properties without disclosing secrets.

## Stop conditions

Stop and report before proceeding if:

- The Apps Script project identity is not clearly the test project.
- The test spreadsheet ID is not the configured database ID.
- The source files already in the project differ from the intended branch in ways that could overwrite newer work.
- The editor reports duplicate top-level declarations or syntax errors.
- A required Script Property is missing or its value is uncertain.
- Any step asks to initialize sheets, migrate account identifiers, archive/delete data, correct job links, rotate secrets, or deploy a web app.

Do not deploy or change web-app access settings as part of this checklist. Runtime verification and deployment are separate, explicitly approved steps.
