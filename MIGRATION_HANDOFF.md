# EJDI Payroll System — Migration Handoff

## Project Identity
- **Name:** EJDI Payroll System (EJDalanon Incorporated)
- **Repo:** `https://github.com/jayyjay-04/EJDI_Payrol_System_Prac.git` (moved to `https://github.com/jayyjay-04/EJDI_Payroll_System.git`)
- **Branch:** `main`
- **Tech Stack:** Pure HTML5, CSS3, strict TypeScript (compiled to ES modules `.js`), Google Apps Script Web App backend, Google Sheets database. No frontend frameworks.
- **Build:** `tsc -p tsconfig.frontend.json` (frontend), `tsc -p tsconfig.json` (backend). Deploy via `npx clasp push`.
- **GAS Deployment ID:** `AKfycbxE9_fxaI-tnj6PWQa1Rbfhq0zc2QOhMF9JnjONtHPcoIHxH4XOyXauXrEZwVdXqvWNtQ`
- **Web App URL:** `https://script.google.com/macros/s/AKfycbxE9_fxaI-tnj6PWQa1Rbfhq0zc2QOhMF9JnjONtHPcoIHxH4XOyXauXrEZwVdXqvWNtQ/exec`
- **GAS Script ID:** `1Kn4peZpH1Ibw8YhnhsFKYIwQ8amlWVnWQ6ujS50x3XQm29Uu5h4XO4YH`

## Current Git Status (as of commit `6387de4`)
Working tree clean. All changes pushed to `origin/main`.

## Database Schema (15 tabs in `TIMELOGS DEMO.xlsx`)
1. `Employees` — `Employee ID` (number PK), `Name` ("First.Last"), `Role` (number), `Base_Schedule` (string), `Status` ("Active"|"Inactive")
2. `Access` — `TimeStamp`, `Access` ("Admin"|"Manager"|"Dev"), `Email`, `Employee ID`?, `Password`?
3. `Settings` — `Parameter` ("SSS_Rate"|"PhilHealth_Rate"|"PagIBIG_Rate"|"OT_Multiplier"), `Value` (number)
4. `Time_Entries` (18,817 rows) — `ID` (composite EmployeeID+MMDDYYYY), `Employee ID` (number), `Time Entry` ("YYYY-MM-DD HH:mm:ss")
5. `TimeEntry_Dispute` — `Date`, `Employee ID`, `Time Entry 1..6`, `Remarks` ("Correction"|"LEAVE")
6. `Overtime` — `Employee ID`, `Date`, `Hours`
7. `Schedules` — `Schedule ID`, `Monday`..`Sunday`, `Grace Period`
8. `Schedule_History` — `Employee ID`, `Schedule ID`, `Effective_From`, `Effective_To`
9. `Custom_Breaks` — `Employee ID`, `Break 1 Mins`, `Break 2 Mins`, `Effective_From`, `Effective_To`
10. `Holidays` — `Date`, `Holiday Name`, `Type` ("Regular"|"Special")
11. `Pay_Components` — `Component_Name`, `Type` ("ADD"|"DEDUCT"), `Default_Frequency`, `Description`
12. `Compensation` — `Employee ID`, `Type`, `Description`, `Amount`, `Frequency`, `Effective_Date`
13. `Generated_Payroll` — `TimeStamp`, `SSID`, `actionBy`
14. `Updates` — `Table`, `UpdatedBy`, `TimeStamp`
15. `Logs` — `TimeStamp`, `ActionBy`, `Type`, `Data`

## Backend (`src/backend/`)
- `Code.ts` — `myFunction()` + `onEdit(e: GoogleAppsScript.Events.SheetsOnEdit)` — tracks direct Google Sheets edits to `Updates` tab (ignores `Updates`/`Logs`)
- `Main.ts` — `doGet()` serves `index.html`
- Compiled to `dist/` (Code.js, Main.js, appsscript.json, index.html)

## Frontend Shared (`src/frontend/shared/`)
- `sheetsApi.ts` — `fetchSheetTable<T>(tableName)`, `fetchAllSheetTables()`, `postSheetMutation(payload)` (text/plain CORS bypass)
- `store.ts` — `PayrollStore` singleton with IndexedDB (`ejdi_payroll_cache_db`, object store `tables`, keyPath `table`) + RAM Map cache. Stale-while-revalidate:
  - `getTable<T>(tableName, { forceRefresh?, onRevalidated? })` — cached rows return immediately (0ms UI); background `fetchRemoteTimestamps()` deduped to single in-flight Promise; fetches fresh only when remote timestamp differs; invokes `onRevalidated(freshRows)` on change
  - `mutateTable(payload)` — writes via Apps Script, invalidates RAM + IndexedDB
  - `invalidateTable(tableName)` — clears RAM + IndexedDB
- `dateUtils.ts` — `normalizeDate(raw)`, `normalizeTime24(raw)`, `normalizeComponentType(raw)`, `formatEmployeeName(rawName)`

## Stage Completion Status

### Stage 0 — Login (`Auth/`) ✅ WIRED
- `Login.html`, `Login.ts`, `loginBridge.ts` — loads `Access` via `PayrollStore.getTable`, Google email policy (Admin bypass, Manager/Dev lock), sessionStorage session, redirect to Landing Page

### Stage 1 — Master_Data ✅ WIRED + CLEANED
- `Master_Data.html` — all `data-demo-action` → `data-action`, removed stage badge, removed "Source: TIMELOGS DEMO.xlsx", placeholder notice cleaned
- `Master_Data.ts` — `loadAllStage1Tables()` fetches all 9 tables via `Promise.all` + `PayrollStore.getTable()` with `onRevalidated` callbacks; Access edit/remove/grant wired via `mutateTable`

### Stage 2 — Attendance_DTR ✅ WIRED + CLEANED
- `Attendance_DTR.html` — removed stage badge, KPI IDs added (`totalEntriesValue`, `lastSyncSourceValue`, `slotsPerDayValue`, `incompleteDaysValue`), `data-demo-action` → `data-action`, added "Sync from Device" button, placeholder notice cleaned, `type="module"`
- `Attendance_DTR.ts` — loads `Time_Entries` + `Employees` via `PayrollStore.getTable()` with cache + `onRevalidated`; 10-minute anti-spam filter; 6-slot DTR pivot; KPI population; buttons wired (Sync from Device → `runBiometricsSync()`, Clean & Pivot → forceReload, CSV upload, search, tabs)
- `biometricsSync.ts` — `fetchFromBiometricsMachine(lastSyncTimestamp?)` placeholder hook + `runBiometricsSync()` dedupes against `Time_Entries.ID`

### Stage 3 — DTR_Audit ✅ WIRED + CLEANED
- `DTR_Audit.html` — removed stage badge, KPI IDs added (`flaggedShiftsValue`, `disputeCountValue`, `overtimeCountValue`), `data-demo-action` → `data-action`, placeholder notice cleaned, `type="module"`
- `DTR_Audit.ts` — loads `TimeEntry_Dispute`, `Overtime`, `Employees` via `PayrollStore.getTable()` with cache + `onRevalidated`; evaluates audit flags (Missing Punch, Paid LEAVE exempt); disputes filter; OT render; buttons wired (File Dispute/Leave, Finalize DTR, Add OT Record)

### Stage 4 — Payroll_Generation ❌ NEXT STEP
- `Payroll_Generation.html` — cleaned (badge removed, banner updated, KPI IDs `activeEmployeesKpi`, `grossEarningsKpi`, `data-demo-action` → `data-action`, notice cleaned, `type="module"`)
- `Payroll_Generation.ts` — **NOT YET WIRED** — still uses hardcoded `sampleDraft` payroll register. Needs:
  - Live data loading: `Employees` (Active only), `Compensation`, `Settings`, `Holidays`, `Overtime`, `Time_Entries`, `TimeEntry_Dispute`
  - Computation engine: days present, holiday premium (Regular +100%, Special +30%, 3-day lookback), late/UT/overbreak, OT (Daily Basic / 8 × OT_Multiplier), statutory deductions (SSS, PhilHealth, Pag-IBIG, Tax), net pay
  - Buttons: "Recompute Draft" (recompute), "Lock & Save Run" (appendRow to `Generated_Payroll`)
  - KPI strip populated from computed results
  - Statutory toggle checkboxes (SSS, PhilHealth, Pag-IBIG)

### Stage 5 — Reports_Payslips ❌ NOT WIRED
- `Reports_Payslips.html` — cleaned (badge removed, banner updated, `data-demo-action` → `data-action`, notice cleaned, `type="module"`)
- `Reports_Payslips.ts` — **NOT YET WIRED** — still uses hardcoded `payslips` object, `renderGeneratedPayroll`, `renderUpdates`, `renderLogs`. Needs:
  - Live data: `Generated_Payroll`, `Updates`, `Logs`
  - Payslip preview per employee
  - Export Gov Remittance CSV, Export PDF Payslips

### Dashboard — Landing_Page ✅ CLEANED (HTML only)
- `Landing_Page.html` — removed preview-badge, cleaned cycle summary text
- `Landing_Page.ts` — still has hardcoded `periodData` demo object (3 periods). Will need live wiring later but doesn't block Stage 4.

## Key Architectural Rules
- **No inline comments (`//`)** — only block-level comments (`/** ... */`) above functions/classes/major logic blocks
- **No file-path headers** in code files
- **All module scripts use `type="module"`** in HTML
- **Caching:** IndexedDB + RAM, stale-while-revalidate via `PayrollStore.getTable()` with `onRevalidated` callbacks
- **Mutations:** `PayrollStore.mutateTable()` with `action: "appendRow" | "replaceTable" | "updateRow"`, `updatedBy` field, stamps `Updates` tab

## Immediate Next Step
Wire **Stage 4 — `Payroll_Generation.ts`** to live data and implement the payroll computation engine algorithm. Then proceed to Stage 5 (`Reports_Payslips.ts`) and add tests (`package.json` currently has `test: echo "no test specified"`).
