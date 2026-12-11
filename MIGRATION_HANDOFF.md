# EJDI Payroll System — Migration Handoff (Updated)

Last updated: 2026-12-11 · Branch `main` · Remote `https://github.com/jayyjay-04/EJDI_Payroll_System.git`

## Stack & Build

- Static multi-page frontend (HTML/CSS) + strict TypeScript, no framework. Google Apps Script backend, Google Sheets as database (zero schema changes allowed).
- Frontend build: `npx tsc -p tsconfig.frontend.json` → `src/frontend/js/` (compiled JS is committed and must stay in sync).
- Backend build: `npx tsc -p tsconfig.json` → `dist/` (.clasp.json rootDir `dist/`).
- No test/lint scripts. Comment policy: block `/** */` above functions only, no inline comments.
- Standing instruction: push after every update. Recent commits: `3a6c336` Stage 5, `bdf4894` blank-row fix, `7cb3493` Stage 4, `2b948a1` DTR display fix, `8f28c2c` Title Case + Incomplete fix.

## Architecture Notes

- `PayrollStore` (`src/frontend/shared/store.ts`): RAM + IndexedDB cache (`ejdi_payroll_cache`), stale-while-revalidate via `getTable(name, { onRevalidated })`, `mutateTable` POSTs JSON. Cache invalidation driven by the `Updates` sheet stamps.
- Client demo persistence: `localStorage` key `ejdi_demo_state` overlays sheet tables per module. Recognized overlay keys: `employees`, `compensation`, `timeEntries`, `disputes`, `overtime`, `schedules`, `customBreaks`, `settings`, `holidays`, `accessRows`, `lockedRuns`, `lastSyncSource`. Modules prefer overlay arrays over freshly fetched sheet rows when present.
- Cutoff sync: Header owns `#periodSelect`; value `ejdi_period` in sessionStorage stores cutoff key `YYYY-MM-01` or `YYYY-MM-16`. Modules listen for `periodchange` (explicit user pick, honored) and `headerready`. Auto-sync falls back to the latest cutoff present in `Time_Entries`, then today's cutoff. Range: 01→01–15, 16→16–EOM.
- Roles: real login role in sessionStorage `ejdi_role`; header preview switcher uses `ejdi_preview_role`. `FINANCE` = write, `HR` = read-only (write buttons disabled). `rolechange` event re-renders guards.
- Time handling (`src/frontend/shared/dateUtils.ts`): `normalizeTimestamp` converts ISO-Z/offset/plain/serial/epoch/`Date` values to Asia/Manila wall time; `normalizeDate`/`normalizeTime24` are Manila-aware; `formatEmployeeName` Title-Cases (period-separated or lowercase names).
- Tables: `bindSortableHeaders(table, onSort)` (2-arg) + `sortRows` from `src/frontend/shared/tableSort.ts`; bind once per table, sort before paginate, minimum 10 rows/page.

## Module Status

- **Dashboard (`Landing_Page`)**: Wired to the legacy 11-field payroll engine (loads Employees, Time_Entries, TimeEntry_Dispute, Compensation, Settings, Overtime, Holidays, Schedules, Schedule_History, Custom_Breaks, Generated_Payroll). Anti-spam, disputes, schedule/grace/custom-break penalties, holiday premiums (incl. unworked Regular eligibility), frequency-based components, statutory deductions. Single-screen fit only at >1024px and min-height 681px. Cut-off Audit table fits its panel (no horizontal scroll).
- **Stage 1 Master_Data**: Demo CRUD/filter/activation/HR gating over demo overlay. All split-panel tables (Components & Compensation, Shift Templates, Overrides & Custom Breaks, Global Settings & Holidays, System Access Control) fit panels without horizontal scroll.
- **Stage 2 Attendance_DTR**: 6-slot pivot (8:00 AM, 12:00 PM, 1:00 PM, 3:00 PM, 3:20 PM, 5:00 PM), 10-min anti-spam, Manila-correct bucketing/display (12-hour), CSV upload preview to overlay, manual punch logging. `fetchFromBiometricsMachine()` is still a stub returning `[]` (see Remaining Gaps).
- **Stage 3 DTR_Audit**: Live exception engine (Late/UT/Overbreak/Incomplete computed per employee-day; Incomplete only for odd punch counts with actual punches), KPI strip, Exceptions Only default filter + flag-type filter + search, Fix/Dispute modal, dispute/leave logging (6-slot correction or LEAVE), overtime logging (0.5-step), all persisted to `ejdi_demo_state` (`disputes`/`overtime` keys feed Dashboard/Stage 4/5). Sortable + paginated (min 10).
- **Stage 4 Payroll_Generation**: Live cutoff payroll — normalized statutory rates (`>1` → /100), daily-rate detection (`"daily"` or non-semi/month frequency with `Amount < 3000`, incl. fallback), salaried proration by worked/scheduled days, holiday premiums on worked holidays, OT pay, DTR minute deductions, other deductions, `Effective_Date` + First/Second Cutoff comp filtering. Lock & Save writes `RUN-YYYYMMDD-HHMM` to `Generated_Payroll` and snapshots to `ejdi_demo_state.lockedRuns` (local snapshot saved even if sheet write fails).
- **Stage 5 Reports_Payslips**: Locked-run dataset preferred per cutoff, else live computation identical in structure to Stage 4. B&W payslip preview; single/batch PDF via print window (`page-break-after: always` per payslip, titles `EJDI_Payslip_<ID>_<Cutoff>.pdf` / `EJDI_Payslips_Batch_<Cutoff>.pdf`), `PAYSLIP_PDF` audit entry to `Logs`. Gov remittances CSV (`EJDI_Gov_Remittances_<Cutoff>.csv`). Sortable/paginated `Generated_Payroll` (demo locked runs merged, real `RUN-` IDs), `Updates`, and `Logs` (ActionBy/actionBy normalized).

## Backend (`src/backend/`, Apps Script)

- `Main.ts` `doGet`: dispatches `getTable`/`getAll` JSON reads, otherwise serves the `index` HtmlOutput.
- `Code.ts`: `verifyLogin` (POST), real `appendRow`/`updateRow`/`replaceTable` writes mapped onto sheet headers, `Updates` stamping after mutations, `onEdit` direct-edit stamper, Manila timestamp formatting (`Utilities.formatDate(..., "Asia/Manila", ...)`), and cutoff-aware locking (guarded tables `Time_Entries`/`TimeEntry_Dispute`/`Overtime` locked only for cutoffs present in `Generated_Payroll` SSID/Period values).
- Handles both `ActionBy`/`actionBy`-style header variance by header-name mapping.

## Remaining Gaps / Blockers

1. **Backend deployment pending (manual)**: run `npx clasp push` and publish a NEW web-app deployment version for the repo backend to replace the currently deployed script. Until then the live deployment still runs its older handlers; the frontend is resilient either way. Verify `verifyLogin`, a test `appendRow`, and `getTable` date formatting immediately after deploying. Note the pre-existing `Admin` bypass in `verifyLogin` (Admin role authorized without an Access-row password match).
2. **Biometrics device fetch**: `fetchFromBiometricsMachine()` returns `[]`. CSV upload works; a live device pull needs the machine endpoint/credentials/protocol from the supervisor.
3. **Dashboard vs Stage 4/5 engine divergence**: Dashboard (legacy) pays unworked Regular-holiday premiums and applies full legacy frequency rules; Stage 4/5 (per current spec) pay worked-holiday premiums only and use simpler frequency handling. Net figures can differ between Dashboard and Stage 4/5 for the same cutoff until one engine is chosen as canonical.
4. **Live Settings data anomaly**: `SSS_Rate`, `PhilHealth_Rate`, and `PagIBIG_Rate` are all stored as `12` in the live Settings sheet; normalized to 12% each. Confirm correct values with the client (expected roughly SSS 12 / PhilHealth 5 / Pag-IBIG 2).
5. **Demo-overlay writes**: Stage 3 disputes/overtime and Master_Data CRUD persist to `ejdi_demo_state` (and sync across stages), not yet to Sheets rows. Backend mutations now exist repo-side; wiring overlay saves to also call `mutateTable` is a follow-up once the backend is deployed and tested.
6. **Print from page**: Stage 5 `@media print` isolates `#payslipPreviewCard`; popup-blocked fallback uses `window.print()` on the main page.
