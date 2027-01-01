# STIKI migration candidate (built 2027-01-01) - NOT TESTED, NOT DEPLOYED
Base: main. Backend: tested files from the Drive "gas-backend" folder.
Added: ProductionEmployeeSchemaMigration.gs and worker.js (both from PR #9),
spreadsheet ID typo fix in DeletedAccountsArchiveService.gs.
GASIndex/GASStyles are saved as Index.html/Styles.html.
Client.html: PROVISIONAL - longer branch version plus the PR #9 date-pattern fix.
Confirm which client your test project ran before using it.
cloudflare-worker/worker.js deploys separately from Apps Script.
Do not run any setup or migration function without a backup and approval.
