# EJDI Payroll System — Progress Tracker

> **Rule:** Every update (fix, feature, refactor) must be appended to the Update Log below in the same commit, and the affected module's row updated. Newest entries first.

Last updated: 2026-12-11

## Final module-by-module check — pass status

| # | Module | Status |
|---|--------|--------|
| 1 | Header | ✅ Checked — `190dabf` |
| 2 | Sidebar | ✅ Checked — `3d742c2` |
| 3 | Dashboard (Landing_Page) | ✅ Checked — `479422e`, deep re-pass `e160972` |
| 4 | Master_Data (Stage 1) | ✅ Checked — `e124c76`, deep re-pass `96aa11e` |
| 5 | Attendance_DTR | ✅ Checked — `85528cc` |
| 6 | DTR_Audit | ✅ Checked — `5d37ba0` |
| 7 | Payroll_Generation (Stage 4) | ✅ Checked — `5d37ba0` (dark tokens), engine mirror `34b1266` |
| 8 | Reports_Payslips (Stage 5) | ✅ Checked — `5d37ba0` (dark tokens), deep re-pass `34b1266` |
| 9 | Auth (Login) | ✅ Checked — `af7f2c5` |
| 10 | Shared utilities | ✅ Checked — `0994d40` (+ theme in `3d742c2`) |
| 11 | Backend (Apps Script) | ✅ Checked — `a8b2a33`, deployed v7 (`46b885a`) |

## Module / file inventory

### Shared shell (loaded on every page)
| Module | Files | Notes |
|--------|-------|-------|
| Header | `src/frontend/Header/Header.html` `.ts` `.css` → `src/frontend/js/Header/Header.js` | Cutoff period selector (generated `YYYY-MM-01`/`16` keys), FINANCE/HR preview-role switcher (`ejdi_preview_role`), dispatches `periodchange` / `rolechange` / `headerready` |
| Sidebar | `src/frontend/Sidebar/Sidebar.html` `.ts` `.css` → `src/frontend/js/Sidebar/Sidebar.js` | Nav + active-section highlight + mobile drawer + theme toggle + sign-out (clears `ejdi_role`, `ejdi_user`, `ejdi_period`, `ejdi_preview_role`) |
| Auth | `src/frontend/Auth/Login.html` `.css`, `loginBridge.ts` → `js/Auth/loginBridge.js` | Google GIS login, server-side `verifyLogin`, sets `ejdi_role` (Admin/Manager/Dev) + `ejdi_user` (legacy `Login.ts` stub deleted in `af7f2c5`) |
| Shared CSS | `src/frontend/Modules/Module_Shared.css` | Theme tokens (light/dark), `.table-scroll`, `.db-table`, KPI cards, breakpoints 1024/768/480 |

### Feature modules (Stage order)
| # | Module | Files | Notes |
|---|--------|-------|-------|
| — | Dashboard | `src/frontend/Dashboard/Landing_Page/Landing_Page.html` `.ts` `.css` → `js/Dashboard/Landing_Page/Landing_Page.js` | Live-wired legacy payroll engine; KPIs, cutoff breakdown, cut-off audit & run status |
| 1 | Master_Data | `src/frontend/Modules/Master_Data/Master_Data.html` `.ts` `.css` → `js/Modules/Master_Data/Master_Data.js` | Demo CRUD: employees, components/compensation, schedules, overrides, holidays, settings, access; HR gating |
| 2 | Attendance_DTR | `src/frontend/Modules/Attendance_DTR/Attendance_DTR.html` `.ts` `.css`, `biometricsSync.ts` → `js/Modules/Attendance_DTR/*.js` | DTR logging/upload preview, pivoted employee grid, 12-hour punch display, Manila timezone normalization |
| 3 | DTR_Audit | `src/frontend/Modules/DTR_Audit/DTR_Audit.html` `.ts` `.css` → `js/Modules/DTR_Audit/DTR_Audit.js` | Exception engine (late/UT/overbreak), dispute & overtime workflows, finalize DTR |
| 4 | Payroll_Generation | `src/frontend/Modules/Payroll_Generation/Payroll_Generation.html` `.ts` `.css` → `js/Modules/Payroll_Generation/Payroll_Generation.js` | Semi-monthly payroll calc, register, Lock & Save → `Generated_Payroll` + `Logs` snapshot |
| 5 | Reports_Payslips | `src/frontend/Modules/Reports_Payslips/Reports_Payslips.html` `.ts` `.css` → `js/Modules/Reports_Payslips/Reports_Payslips.js` | Payslip view, B&W PDF print (single/batch), gov remittance CSV, run history, audit logs |

### Shared utilities (`src/frontend/shared/` → `src/frontend/js/shared/`)
| File | Notes |
|------|-------|
| `dateUtils.ts` | `normalizeTimestamp` (Asia/Manila; handles Date, epoch, Sheets serials, tz-aware ISO), `normalizeDate`, `normalizeTime24`, `formatEmployeeName` (Title Case) |
| `sheetsApi.ts` | Apps Script GET `getTable`/`getAll`, POST mutations; hardcoded web-app endpoint |
| `store.ts` | `PayrollStore.getTable` / `mutateTable` (RAM + IndexedDB cache `ejdi_payroll_cache_db`) |
| `tableSort.ts` | `bindSortableHeaders(table, onSort)` (2-arg), `sortRows` (string/number/date), `data-sort-key`/`data-sort-type` |
| `theme.ts` | `initTheme` / `toggleTheme` / `getActiveTheme`; delegated `[data-theme-toggle]` binding; syncs label on `ejdi:sidebar-mounted`; floating toggle only on pages without `#sidebar-container` (e.g. Login) |

### Backend (`src/backend/` → `dist/` via `tsconfig.json`, deploy with `npx clasp push`)
| File | Notes |
|------|-------|
| `src/backend/Main.ts` | `doGet()` serves `index` |
| `src/backend/Code.ts` | `onEdit` → `Updates` logger; `formatManilaTimestamp` (`Asia/Manila`) |
| `dist/appsscript.json` | manifest, `"timeZone": "Asia/Manila"` |
| `dist/index.html`, `dist/Code.js`, `dist/Main.js` | compiled output for clasp |

### Build
| Command | Output |
|---------|--------|
| `npx tsc -p tsconfig.frontend.json` | `src/frontend/js/` (committed; keep in sync with TS) |
| `npx tsc -p tsconfig.json` | `dist/` |
| `npx clasp push` (+ new web-app deployment) | Apps Script deploy |

## Pending / known issues
- ✅ **Backend deployed 2026-12-11:** bound project is `1Uqt0bJXxauU-JCqGd8Myg_uoKpgv0XA1JCOl-J9ZSq9yQsthEoB3A6wN` (EJDI sheet → Extensions → Apps Script) and owns deployment `AKfycbxE9…`. Its HEAD had been overwritten with a generic CRUD template, but the deployment still served the v3 full-API snapshot — pull-diff caught this before pushing. Local `.clasp.json` (gitignored) now points to `1Uqt0bJX…`; `clasp push --force` + version 7 + `clasp deploy -i AKfycbxE9… -V 7` updated it in place. Manifest access preserved as `ANYONE_ANONYMOUS` (repo `dist/appsscript.json` aligned in `46b885a`). Verified live: `getTable/Holidays` returns Manila-formatted dates (`2026-07-10 00:00:00`, was UTC ISO). Frontend endpoint restored to `AKfycbxE9…` (`46b885a`, superseding interim `AKfycbyo9xz…` switch in `44f79a4`); the unused `AKfycbyo9xz…` deployment in unbound project `1Kn4peZp…` can be deleted in the UI. ⚠️ Note: `ANYONE_ANONYMOUS` means endpoints are callable by anyone with the URL (pre-existing posture, unchanged).
- ⚠️ **Action needed in sheet:** the single Admin row in `Access` has an empty `Password` cell (verified 2026-12-11). After `a8b2a33` deploys, Admin password login will fail until a Password is set for that row — Admins can still sign in via Google (frontend GIS path). Set the Admin password in the sheet before/while deploying.
- ℹ️ `dist/index.html` is a legacy standalone landing stub (blue/Slate styling) served by `doGet` at the web-app root; not part of the static frontend modules. Leave or replace separately.
- ⚠️ Freeze hardening (optional): `payloadCutoffKeys` only inspects `Date`/`Time Entry` fields in the mutation payload, so an `updateRow` touching only non-date fields of a locked-cutoff row would not be blocked server-side. Frontend gating covers normal flows.
- ⚠️ **Master_Data CRUD is overlay-only**: all Stage 1 creates/edits/deactivations write to the `ejdi_demo_state` localStorage overlay (which Dashboard/Payroll/Reports then read) and never call `PayrollStore.mutateTable` — nothing reaches Google Sheets. Wiring real sheet mutations is a product decision (backend endpoints exist); until then "Sync Master Data" (clears overlay + force-reloads) is the reset path.
- ⚠️ Live `Settings` rates anomaly: `SSS_Rate=12`, `PhilHealth_Rate=12`, `PagIBIG_Rate=12` (uniform values look like seed data; frontend normalizes `<1` as fraction).
- ⚠️ `MIGRATION_HANDOFF.md` referenced by commit `b37d6b7` is missing from the working tree/tracking — confirm whether it should exist.
- Unconfirmed legacy interpretations (payroll engine): statutory rate scale, schedule cell formats, overbreak definition, holiday prior-day lookback, Monthly-frequency cutoff (assumed first cutoff), 1-punch valid-day rule, UT grace.
- ⚠️ Google JWT email claim in `loginBridge.ts` is parsed client-side without server-side token verification (inherent to static frontend; password path uses server `verifyLogin`). Consider server-side GIS token verification in Apps Script.

## Update log (newest first)

### 2026-12-14
- **Unified payroll engine (`src/frontend/shared/payrollEngine.ts`)** created as single source of truth for payroll calculations: `computePayrollEngine`, `computeCutoffTotals`, and all helpers (basic-pay classification, frequency scaling, holiday/OT/statutory/DTR deductions, rounding). Exports shared types (`EmployeeRow`, `CompensationRow`, `SettingRow`, `OvertimeRow`, `TimeEntryRow`, `DisputeRow`, `ScheduleTemplateRow`, `ScheduleHistoryRow`, `CustomBreakRow`, `HolidayRow`, `EngineInput`, `ComputedPayrollRow`) and utilities (`normalizeDate`, `normalizeTimestamp`, `formatEmployeeName`, `getCutoffKey`, `getCutoffLabel`, `getCurrentCutoffKey`, `getCutoffRange`, `addDays`, `round2`, `getSetting`, `getRateSetting`).
- **Dashboard (`Landing_Page.ts`) refactored** to import `computePayrollEngine`/`computeCutoffTotals` from shared engine, removing ~400 lines of duplicate calculation logic. Module-level state restructured for helper functions (`computeForCutoff`, `renderBreakdown`, `renderAuditTable`, `getMergedTables`).
- **Payroll_Generation (`Payroll_Generation.ts`) refactored** to thin wrapper around shared engine; imports `normalizeDate`, `normalizeTimestamp` from shared module.
- **Reports_Payslips (`Reports_Payslips.ts`) refactored** to import shared engine + `normalizeDate`/`normalizeTimestamp`; local `EmployeeRow` replaced with shared type (Status required).
- All three modules compile cleanly (`npx tsc -p tsconfig.frontend.json` passes).

### 2026-12-11
- `34b1266` — **Reports_Payslips (Stage 5) deep re-pass + Payroll_Generation engine mirror** (identical `computeDraft`/`computePayslipRows` logic): (1) Daily-frequency ADD/DEDUCT comps now count ×workedDays (per-diem allowances and daily loan deductions were silently dropped: `daily ? 0`); (2) blank Frequency treated as per-pay-period ×1 instead of ×0.5; (3) per-period allowances no longer zeroed at 0 worked days (legacy Dashboard rule); (4) Regular holiday premium now also pays unworked days when the previous day was worked (legacy prior-day rule), and unknown holiday Type pays nothing instead of defaulting to Special. Register = payslip parity preserved. CSV quoting verified OK. **Remaining known divergences vs Dashboard legacy (documented, not changed):** basic-pay classification (Stage 4/5 freq/amount model vs Dashboard any-freq→daily-rate), `Once` frequency (×0.5 vs effective-in-window ×1), fallback-basic reclassification when no basic/salary comp exists. Live-sheet convention check was blocked by network timeout — confirm before unifying models. Stages 2–4 deep re-passes were paused mid-audit at user redirection (no changes made in those passes except this Stage 4 engine mirror).
- `96aa11e` — **Master_Data (Stage 1) deep re-pass**: 9-table load → `Promise.allSettled` with per-table fallbacks + failure notice; Settings save no longer zeroes a rate when its input is cleared (`Number("")===0` bug); duplicate guards on Add Employee (existing ID), Add Shift Template (existing Schedule ID), Grant Access (existing email); password field masked (`type="password"`); modal focuses first field on open. Verified against live sheets: `Holidays` headers are `Date,Holiday Name,Type` and `Compensation` is `Employee ID,Type,Description,Amount,Frequency,Effective_Date` — interfaces/engines consistent, no schema changes needed.
- `e160972` — **Dashboard deep re-pass**: (1) 11-table load changed from all-or-nothing `Promise.all` to `Promise.allSettled` with per-table `[]` fallback + "Some tables failed to load" notice (same pattern as Reports reload); (2) locked-run matching fixed — reads Payroll's overlay `lockedRuns` (dead `ejdi_demo_runs` key removed) and parses `Generated_Payroll` SSID (`RUN-YYYYMMDD…`/ISO) + `Period` labels into exact cutoff keys with recorded NetPay, month-granularity kept only as legacy fallback; (3) cycle steps now derived from selected cutoff stage (locked → step 5, flags → step 3, otherwise compute step 4) instead of hardcoded HTML classes; (4) explicit Header cutoff picks honored via `honorExplicit` (option injected when no entries yet, storage no longer clobbered to latest data cutoff).
- `46b885a` — **Backend deployed to bound project** `1Uqt0bJX…` (owns `AKfycbxE9…`): pull-diff revealed HEAD overwritten with a generic CRUD template while deployment @3 still served the full API; restored repo `dist/`, aligned manifest access to live `ANYONE_ANONYMOUS`, `clasp push --force` + version 7 + in-place `deploy -i AKfycbxE9…`. Verified live (`Holidays` dates now Manila-formatted). Frontend endpoint reverted from interim `AKfycbyo9xz…` (`44f79a4`) back to `AKfycbxE9…`. Local `.clasp.json` (gitignored) repointed to `1Uqt0bJX…`.
- `44f79a4` — **Frontend endpoint switched** to new backend deployment `AKfycbyo9xz…` @2 (`sheetsApi.ts`, `loginBridge.ts` + compiled JS). `clasp push` + version 2 + deploy completed on project `1Kn4peZp…`; in-place update of old `AKfycbxE9…` was impossible under clasp's login. Manual UI step remains: deployment access for staff + spreadsheet binding confirmation (see Pending).
- `a8b2a33` — **Backend `Code.ts`**: removed `verifyLogin` Admin bypass (any password with role=Admin previously authorized server-side) — all roles now require a matching Access row with non-empty password equality; `getLockedCutoffKeys` also parses compact `RUN-YYYYMMDD` SSIDs (freeze previously relied solely on Period labels); `onEdit` Updates append now maps values by header like `stampUpdatesTable`. Backend `tsc` clean, `dist/` in sync. **Not deployed** — needs `clasp push` + new deployment (see Pending sheet action for Admin password).
- `0994d40` — **Shared `store.ts`**: cache-timestamp fallback now `normalizeTimestamp(new Date())` (Asia/Manila) instead of UTC ISO, matching the Updates-sheet format so stale-while-revalidate comparisons don't force needless refetches; removed unused `STORAGE_PREFIX`. `dateUtils.ts`, `sheetsApi.ts`, `tableSort.ts` audited — no changes needed.
- `af7f2c5` — **Auth**: removed `?email=` query-param auto-login in `loginBridge.ts` (anyone appending `?email=<admin>` got an Admin session with no credential — GIS callback is now the only Google-email path). Deleted dead `Login.ts`/`Login.js` (legacy stub that "verified" any non-empty input; unreferenced by any page). `Login.css` intentionally NOT dark-remapped: its private tokens have inverted semantics (`--muted-light` is the dark-gray text token) and the page is dark-by-design in both themes (white logo panel must stay white for `EJDI_Logo.jpg`); floating theme toggle still persists choice for app pages.
- `5d37ba0` (Reports part) — **Reports_Payslips** pass: no code changes needed. Verified `periodchange`/`headerready` + `honorExplicit` sync, cutoff badge sync; no role badge/HR gating needed (read/export-only page). Print verified theme-safe: PDF popup hardcodes light styles, in-page `@media print` forces black-on-white `.payslip-card`. Dark tokens fixed in same commit.
- `5d37ba0` (Payroll part) — **Payroll_Generation** pass: no code changes needed. Verified preview-role precedence, `periodchange`/`headerready`/`rolechange` + `honorExplicit` cutoff sync, HR gating on Lock & Save, `initTheme`, no `toISOString` defaults, no modal (Escape N/A). Lock & Save writes overlay `lockedRuns` (Reports-compatible); dark tokens fixed in same commit.
- `5d37ba0` — **DTR_Audit (+ Payroll_Generation.css, Reports_Payslips.css)**: Stage 3–5 CSS used private tokens (`--surface`, `--white`, `--black`…) with **no dark overrides** — dark mode left those pages light while Sidebar/Header went dark. Added `:root[data-theme="dark"]` remaps (usage-audited: inversion-safe pairings) to all three files. DTR_Audit modal now also closes on Escape (close button/backdrop already worked). Event wiring (`periodchange`/`headerready`/`rolechange`, `honorExplicit` period sync, preview-role key) verified OK.
- `85528cc` — **Attendance_DTR**: added `periodchange` listener (re-syncs cutoff selector, date filter, renders) — previously only direct select `change` + `headerready` were handled. Modal Escape, biometrics sync wiring, overlay merge (non-empty overlay wins over sheet rows by design) verified OK.
- `e124c76` — **Master_Data**: replaced 5× `new Date().toISOString().slice(0, 10)` form date defaults (effective dates, holiday/override forms) and 2× `toISOString()` Access timestamps with `normalizeDate`/`normalizeTimestamp` (Asia/Manila) — same UTC off-by-one bug class fixed in Attendance (`64f454a`). Modal Escape close, `[hidden]` tab panels, role gating verified OK.
- `479422e` — **Dashboard (Landing_Page)**: added missing `periodchange` listener (panels now re-sync when the Header cutoff changes, not only on `headerready`/direct select change).
- `3d742c2` — **Sidebar**: sign-out now also clears `ejdi_preview_role`; dispatches `ejdi:sidebar-mounted` so theme label syncs; mobile drawer focuses first nav item on open. **Shared `theme.ts`**: replaced direct toggle binding with delegated `[data-theme-toggle]` clicks (fixes dead sidebar toggle + duplicate-ID floating button race when sidebar mounts async); floating toggle only created when no `#sidebar-container`.
- `190dabf` — **Header**: period options were hardcoded `dec-1`/`nov-2`/`nov-1` (never matched `YYYY-MM-01|16` cutoff keys, picks ignored downstream) — now generated in JS (latest 12 semi-monthly cutoffs) with corrected static placeholder; **DTR_Audit + Payroll_Generation**: role precedence swapped to preview-first (`ejdi_preview_role` before `ejdi_role`); Header CSS: added `.sr-only`, `:focus-visible` outlines, narrower period select ≤768px.
- `aa7623c` — Repo backend handlers completed; Stage 4 compensation filtering aligned.
- `3a6c336` — **Stage 5 Reports_Payslips** wired: payslip PDFs (single/batch B&W print), gov remittance CSV, locked-run history, `PAYSLIP_PDF` audit logging, resilient multi-table reload.
- `bdf4894` — **Payroll_Generation**: removed blank-row gap at 10 rows/page via scoped `.data-panel .table-scroll { min-height: 0 }`.
- `7cb3493` — **Stage 4 Payroll_Generation** live cutoff engine.
- `2b948a1` — **DTR_Audit**: restored data display for empty saved cutoffs.
- `8f28c2c` — **DTR_Audit / dateUtils**: Title Case employee names; fixed false Incomplete flags (odd punch count only when punches present and not leave).
- `8e974e6` — **Stage 3 DTR_Audit** built: exception engine + dispute/overtime workflows.
- `1b2cb18` — **Master_Data Settings/Access** tables fit without horizontal scroll.
- `87d22f4` — **Master_Data Schedules** (Shift Templates/Overrides) fit without horizontal scroll.
- `b9e00c1` — **Master_Data Components & Compensation** layout cleanup; header labels humanized; cell tooltips.
- `836b5d3` — **Dashboard**: Cut-off Audit table fits without horizontal scroll.
- `64f454a` — **Attendance/shared**: fixed punch timezone shift — `normalizeTimestamp` converts UTC/epoch/serial values to Asia/Manila wall time; backend `formatManilaTimestamp` added (deploy pending).
- `19de285` — **Attendance_DTR**: punches displayed in 12-hour civilian time.
- `e8f24ef` — Responsive pass 2: sticky sidebar/header refinements, single-screen Dashboard fit (`>1024px`, `min-height:681px`).
- `be6a4ab` — Responsive pass 1: natural page scrolling, table min-heights, breakpoints, 10-row pagination options.

### Earlier history (pre-final-check)
- `1f7ad85` Attendance employee column sized to longest name · `82f90d9` Attendance dropdown sizing · `ba68900` Attendance all-cutoffs default + standard slots · `aedf707` Attendance cutoff blanking fix · `1827dd2` Attendance demo logging/upload/sorting
- `9a0da47` Master_Data demo CRUD + sorting + role gating · `053a69c` Dashboard demo state/role badge/sortable history
- `7165948` Sidebar theme toggle styling + sign-out cleanup · `f880843` light/dark theme tokens · `c7a8a1b` Header FINANCE/HR preview switcher
- `7db9cfe` Landing_Page wired to legacy payroll engine · `72d4301` cutoff selector/breakdown/audit table · `848bf78` `type=module` · `24597a3` Landing_Page live data
- `29be223` theme toggle into sidebar · `3df1665` theme toggle top-right · `083efa4` self-mounting theme toggle · `652a8ab` theme controller · `ee3bd38` theme tokens/controller
- `08a37b1` table sorting utility · `bcea59a`/`7f49a2a`/`c047ab4`/`2acea55` sorting wired into Attendance/DTR_Audit/Payroll/Reports
- `c161f6a` server-side `verifyLogin` · `b37d6b7` migration handoff baseline · `30a73f1` hidden tab panel fix · `02e316b` Reports_Payslips scrollable fix
