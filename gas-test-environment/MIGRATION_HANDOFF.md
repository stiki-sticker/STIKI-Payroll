# Test Environment Migration Handoff

## Purpose and boundary

This folder is a test-preparation package for the STIKI Payroll Apps Script project. It is not a production deployment package and does not authorize a production migration, production spreadsheet access, schema initialization, or web-app deployment.

Target branch: `codex/deli-importer-test-prep`

Target spreadsheet: the existing test spreadsheet with ID:

```text
13axSZNxRWtygG1XMpNw1WTfSYr0PsgO25aWurw4Gc8w
```

Reuse that spreadsheet and its existing tabs/data. Do not create a replacement spreadsheet.

## 1. Script Properties

Configure these in the Apps Script test project's **Project Settings → Script Properties**. Never commit secret values to GitHub or place them in source files.

| Property | Required? | Configuration |
|---|---:|---|
| `DATABASE_SPREADSHEET_ID` | Yes | Set to the test spreadsheet ID above. Do not use the production spreadsheet ID. |
| `FIREBASE_WEB_API_KEY` | Yes | The web API key for the existing `stiki-payroll` Firebase project. Use the project's approved configuration; do not invent or rotate it as part of this handoff. |
| `STIKI_API_BRIDGE_SECRET` | Yes for bridged API calls | Must match the secret configured in the corresponding Cloudflare Worker. Coordinate both sides; do not independently rotate or expose it. |
| `STIKI_DEVELOPER_BOOTSTRAP_ENABLED` | Only during initial developer bootstrap | Set to the exact string `true` only when deliberately performing the one-time bootstrap. The bootstrap code turns it off after successful account creation. Keep it disabled otherwise. |
| `STIKI_DEVELOPER_FIREBASE_UID` | Only during initial developer bootstrap | Firebase UID of the specifically approved developer identity. |
| `STIKI_DEVELOPER_EMAIL` | Only during initial developer bootstrap | Verified email belonging to that same Firebase identity. |
| `STIKI_DEVELOPER_EMPLOYEE_ID` | Only during initial developer bootstrap | Existing employee ID to link to the developer account. |
| `STIKI_APP_URL` | Optional | HTTPS application URL used for the branded employee invitation link. |

The three developer identity properties must identify the same approved person. The bootstrap additionally requires a recently authenticated, email-verified Firebase identity and exactly one matching active employee record. Do not enable bootstrap until those conditions and the employee record have been deliberately confirmed.

The Firebase web API key is used by Apps Script server-side authentication/provisioning. The frontend also initializes Firebase using its client configuration; the client-side Firebase API key is not a substitute for the server-side Script Property.

## 2. Source files and installation

Use the complete contents of the files in this folder. Do not combine partial snippets from different branches.

Recommended manual installation order:

1. In the intended **test** Apps Script project, confirm the project is separate from the production project.
2. Enable visibility of the Apps Script manifest in Project Settings if you need to inspect it. Preserve the test project's existing manifest/deployment configuration. Do not copy the live module's `webapp` access settings into the test project as part of this migration.
3. Add/replace the server-side `.gs` files from this folder, including configuration, database, authentication, authorization, API routing, employee, attendance, biometric mapping, work schedule, holiday, audit, archive and Firebase support files.
4. Add/replace the HTML files `Index.html`, `Styles.html`, and `Client.html`.
5. Save the project, then configure Script Properties as described above.
6. Verify the configured spreadsheet property points to the existing test spreadsheet before opening the application.
7. Use the project's read-only diagnostics (for example, `checkDatabaseSetup()` and the frontend configuration diagnostic) to inspect configuration and expected sheet/header presence. Review their returned reports; do not treat a configured-property boolean as proof that the correct spreadsheet ID is set.

Do not deploy a new web-app version or change deployment access settings as part of file installation. Deployment remains a separate, explicitly approved step. The frontend expects to be opened through its Apps Script web-app context, and API bridge requests depend on the matching Cloudflare Worker configuration.

## 3. Database safety

- `getDatabase_()` opens the spreadsheet identified by `DATABASE_SPREADSHEET_ID`.
- `doGet()` serves the frontend; it does not initialize the database.
- `checkDatabaseSetup()` is the read-only inspection path.
- `setupDatabase()` creates missing sheets/headers. Do not run it merely because files have been copied; only run it when an intentional schema setup/migration has been reviewed and approved.
- `Biometric_Mappings` is part of the main configured sheet set. The separate biometric mapping setup helper is not a routine installation step.
- `Attendance_Import_Exceptions` is created lazily when an authorized admin/developer records an exception decision. A read/list operation does not need to create it.
- Preserve existing test data. Do not clear, replace, or recreate tabs to make the project appear freshly initialized.

## 4. Importer workbook dependency

The Deli workbook importer in `Client.html` loads SheetJS browser build **0.20.3** from:

```text
https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js
```

The app therefore needs access to that CDN from the browser context in which the Apps Script HTML is opened. XLS/XLSX parsing depends on the library loading successfully. This is an external runtime dependency, not a vendored library in this package.

The client also imports Firebase web SDK modules version 13.5.1 from `www.gstatic.com`; the Firebase project configuration in the client must remain aligned with the existing `stiki-payroll` project.

## 5. What this handoff does not do

- It does not change the production spreadsheet or production Apps Script project.
- It does not initialize or migrate any spreadsheet schema.
- It does not create, rotate, or publish secrets.
- It does not configure or deploy the Cloudflare Worker.
- It does not change web-app execution identity or access policy.
- It does not deploy a new Apps Script version.
- It does not claim Apps Script runtime verification. Repository/static source review is distinct from executing the app in the test Apps Script project.

## 6. Completion boundary

After files and Script Properties are installed in the test project, the next operational action is a read-only configuration/database inspection against the existing test spreadsheet. Any schema repair, bootstrap activation, Worker secret change, or deployment should be handled as a separately reviewed action with the appropriate approval.
