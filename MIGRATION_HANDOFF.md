# EJDI Payroll System — Migration Handoff

## Project Identity
- **Name:** EJDI Payroll System (EJDalanon Incorporated)
- **Repo:** https://github.com/jayyjay-04/EJDI_Payroll_System.git
- **Branch:** main
- **Tech Stack:** Pure HTML5, CSS3, strict TypeScript (compiled to ES modules `.js`), Google Apps Script Web App backend, Google Sheets database. No frontend frameworks.
- **Build:** `tsc -p tsconfig.frontend.json` (frontend), `tsc -p tsconfig.json` (backend). Deploy via `npx clasp push`.

## Stage Completion Status
- Stage 0 Login ✅ WIRED
- Stage 1 Master_Data ✅ WIRED
- Stage 2 Attendance_DTR ✅ WIRED
- Stage 3 DTR_Audit ✅ WIRED
- Stage 4 Payroll_Generation ✅ WIRED (live data + computation engine)
- Stage 5 Reports_Payslips ✅ WIRED (live data: Generated_Payroll, Updates, Logs)
- Dashboard Landing_Page ❌ NOT WIRED (hardcoded periodData)

## Remaining Frontend Work
- Landing_Page.ts live KPIs
- Attendance_DTR real biometrics sync + CSV upload parser
- DTR_Audit finalize DTR mutation + OT validation
- Payroll engine refinements (holiday 3-day lookback, late/UT/overbreak, tax)
- Reports CSV/PDF exports
- Tests (replace echo placeholder)

## Notes
- Backend deferred until UI and data structure approved by supervisor.
- Deployment tweaks reverted; focus on completing project first.
- Git push may fail offline; retry when connected.
