# STIKI Attendance and Daily Time PWA Architecture

## Applications

1. **STIKI Payroll (main PWA)** — employee administration, shift planning, attendance monitoring, payroll and reports.
2. **STIKI Daily Time (separate PWA)** — employee-facing clocking interface for personal phones and approved company kiosks.

Both applications use the same Cloudflare API gateway and Google Apps Script backend. Google Sheets remains the system of record. Attendance is not stored separately per device.

## Device modes

### Personal device
- Employee signs in with their own STIKI account.
- Employee can record Time In, Break Start, Break End and Time Out.
- The PWA shows the employee's current attendance state and personal history.
- Device-local storage must never be treated as authoritative attendance data.

### Authorized company kiosk
- Kiosk is registered by an authorized administrator and can be disabled centrally.
- Each employee identifies and authenticates as themselves; no shared employee account.
- Kiosk clocking sessions are short-lived and cleared after the transaction or timeout.
- Do not persist employee passwords or long-lived employee sessions on the kiosk.
- Kiosk events are tagged with the registered Device_ID and source KIOSK.

## Attendance event ledger

Attendance_Events is append-only. Event types:
- TIME_IN
- BREAK_START
- BREAK_END
- TIME_OUT

Each event stores a server-generated timestamp, work date in Asia/Manila, employee, request ID, source, device ID and authenticated actor. The API must derive employee identity from the authenticated session, never from a browser-supplied employee ID.

Duplicate requests must be idempotent using Request_ID. The backend must validate the state transition under a script lock before appending an event. The client clock is informational only; server time is authoritative.

## State transition rules

- No open workday: TIME_IN allowed.
- Working: BREAK_START or TIME_OUT allowed.
- On break: BREAK_END allowed.
- Break ended / working: another BREAK_START or TIME_OUT allowed.
- After TIME_OUT: no further events for that workday.
- Reject duplicate or out-of-order events.
- Do not silently edit or delete an event. Corrections use an authorized adjustment workflow with reason, reviewer and audit trail.

## Shift and attendance calculations

Shifts and Shift_Assignments define expected start/end, grace period and planned break allowance. Late arrival, undertime and overtime are derived from server-recorded events and the effective shift assignment. Do not hard-code a shift or grace period. Overtime must be marked for review/approval before payroll inclusion.

## Security and privacy

- All attendance actions require a valid STIKI session.
- Employee users can access only their own records.
- Developer/Admin attendance views are role-gated.
- Kiosk device credentials are stored as hashes, never plaintext.
- Device status and employee status are rechecked server-side.
- Every administrative adjustment and device management action is audited.
- Location tracking is not enabled by default. If later introduced, it requires a separate policy and explicit notice.

## Database foundation

The existing Attendance sheet is retained for compatibility. New sheets:
- Attendance_Events
- Attendance_Devices
- Attendance_Adjustments
- Shifts
- Shift_Assignments

The new sheets are added through the existing setupDatabase() migration, which preserves existing rows and appends missing headers. Archive metadata is tracked in Archive_Index and Archive_Run_Log. Archived records are stored in a separate archive spreadsheet, not mixed into the active operational workbook.

## Implementation sequence

1. Add the event, device, adjustment and shift schemas. (Completed in Config.gs.)
2. Implement authenticated event APIs, state-transition validation and employee/admin read access.
3. Extend the Cloudflare gateway allowlist for the new API actions.
4. Build the separate Daily Time PWA with personal and kiosk modes.
5. Build the main Attendance dashboard and shift assignment UI.
6. Test duplicate submissions, offline behavior, invalid transitions, disabled devices, inactive employees, session expiry and audit history before production use.
