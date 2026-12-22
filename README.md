# STIKI Payroll

Public GitHub Pages frontend for the STIKI Payroll PWA. Backend and database: Google Apps Script and a private Google Spreadsheet.

## Architecture
- Frontend: HTML, CSS, JavaScript, PWA shell
- Hosting: GitHub Pages
- Backend: Google Apps Script Web App
- Database: Google Sheets in the owner's Google account

## Current status
- [x] Public repository created
- [x] Google Sheets database foundation configured
- [x] Apps Script web app deployed and health endpoint verified
- [x] Initial frontend shell committed
- [ ] Verify GitHub Pages deployment
- [ ] Verify browser-to-Apps-Script connectivity and CORS behavior
- [ ] Implement secure sign-in and server-side role authorization
- [ ] Implement employee, attendance, leave, and payroll modules

## Security
This repository is public. Never commit passwords, API secrets, private employee information, payroll records, spreadsheet credentials, or session tokens.
The current page is only a foundation/health-check screen. It does not provide authentication or payroll functionality. Do not enter personal or payroll data through it.
All future data operations must authenticate users and enforce role and employee-level access checks on the Apps Script backend. Never rely on browser-side checks for authorization. The service worker caches only static frontend files, never private API responses.

## Enable GitHub Pages
Open Settings > Pages. Under Build and deployment, choose Deploy from a branch, select main and /(root), then save.

## Backend endpoint
The frontend health indicator calls the deployed Apps Script URL in app.js. This URL is a public endpoint, not a secret. Browser fetch/CORS behavior must be verified on the published site before relying on it. Never put an API secret in frontend code.

## Employee ID format
STIKI-001, STIKI-002, and so on.
