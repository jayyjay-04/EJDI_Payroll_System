# EJDI Payroll System

Internal payroll portal for EJDalanon Incorporated (EJDI). The system manages employee master data, attendance/DTR capture, DTR audit, semi-monthly payroll generation and locking, and payslip reporting.

## System Architecture

| Layer | Technology | Location |
|---|---|---|
| Frontend | TypeScript compiled to ES modules | `src/frontend/` (sources), compiled output in `src/frontend/js/` |
| Backend API | Google Apps Script Web App (`Code.js`) | `src/backend/Code.ts` (compiled with `tsconfig.json`) |
| Datastore | Google Sheets tabs | One spreadsheet; each tab is a table (e.g. `Employees`, `Time_Entries`, `Access`, `Updates`) |

Key frontend pieces:

- `src/frontend/shared/sheetsApi.ts` — `fetchSheetTable` / `postSheetMutation` calls to the Apps Script Web App (`GAS_URL`).
- `src/frontend/shared/store.ts` — `PayrollStore`: stale-while-revalidate cache (in-memory Map + IndexedDB `ejdi_payroll_cache_db`) keyed by the `Updates` sheet tracker timestamps.
- `src/frontend/shared/auth.ts` — session handling (`getSession`, `requireAuth`, `logoutAndRedirect`); tokens live in `sessionStorage` (`ejdi_token`, `ejdi_role`, `ejdi_user`, `ejdi_preview_role`, `ejdi_employee_id`).
- `src/frontend/Header/` and `src/frontend/Sidebar/` — shared chrome injected into every protected page; the header renders the signed-in user and permission badge from the live session.

Backend (`Code.ts`) responsibilities:

- `doGet` — `getTable` and `getAll` read endpoints (the `Access` sheet is blocked from direct GET access).
- `doPost` — `verifyLogin`, `verifyGoogleEmail`, `logout`, and RBAC-guarded mutations (`appendRow`, `updateRow`, `replaceTable`).
- Sessions are stored in `CacheService` ScriptCache with a 6-hour TTL (`SESSION_TTL_SECONDS`).
- Every successful mutation stamps the `Updates` tracker tab, which is how all clients know their cached tables are stale. Direct edits in Google Sheets are stamped by the `onEdit` trigger.

Important build rule: **the browser executes the compiled JavaScript in `src/frontend/js/`, not the TypeScript sources.** After editing any `.ts` file you must recompile (see below), or the page will silently keep running the old build — including an old `GAS_URL`.

## Running Locally

```bash
npm install
npx tsc -p tsconfig.frontend.json   # compiles src/frontend/**/*.ts -> src/frontend/js/
```

Serve the frontend root on a local static server, e.g. port `5500`:

```bash
npx serve src/frontend -l 5500
# or use the VS Code Live Server extension with src/frontend as the root
```

Then open `http://localhost:5500/Auth/Login.html`.

Notes:

- The frontend talks to the deployed Apps Script Web App directly, so local development uses the live Google Sheet. There is no local backend mock.
- `npx tsc -p tsconfig.frontend.json --noEmit` type-checks without emitting.
- Backend type-check/build: `npx tsc -p tsconfig.json` (emits to `dist/`).

## User & Role Management (`Access` Sheet)

The `Access` tab is the user database. Required columns:

| Column | Content |
|---|---|
| `Access` | Role: `Admin`, `Dev`, or `Manager` |
| `Email` | Login email (also stored as the session user) |
| `Employee ID` | Optional numeric ID; users may sign in with email **or** Employee ID |
| `Password` | **SHA-256 hex digest** (64 lowercase hex chars) — never plaintext (see below) |

Permission mapping (`mapRoleToPermission` in `Code.ts`, mirrored in `auth.ts`):

| Role | Permission tier | Access |
|---|---|---|
| `Admin` | `FINANCE` | Read/write |
| `Dev` | `FINANCE` | Read/write |
| `Manager` | `HR` | Read-only (writes rejected by the backend except `Logs`) |

On login and on every `getSession()` call, `ejdi_preview_role` in `sessionStorage` is locked to the user's permission tier, which drives the modules' read-only gating. There is no manual role-preview toggle anymore.

### Password hashing

`verifyLogin` hashes the submitted password with `sha256Hex()` (Apps Script `Utilities.computeDigest`, SHA-256, UTF-8, lowercase hex) and compares it against the stored digest. Plaintext passwords in the sheet will **not** authenticate after the hashed backend is deployed.

To hash new or reset passwords:

1. Temporarily enter the plaintext password in the user's `Password` cell.
2. In the Apps Script editor, select **`hashExistingAccessPasswords`** in the function dropdown and click **Run**. It rewrites every non-empty plaintext cell to its SHA-256 digest and skips cells that already match `/^[a-f0-9]{64}$/i`, so it is safe to re-run after each reset.
3. Confirm the cell now shows a 64-character hex string.

Migration order for the hashing rollout: push the new `Code.ts` to the Apps Script project → run `hashExistingAccessPasswords` once → **then** deploy the new version (Manage deployments → New version). Deploying before migrating locks everyone out until the migration is run.

## Updating the Apps Script API

1. Edit `src/backend/Code.ts`.
2. Compile: `npx tsc -p tsconfig.json` (zero errors required) and paste/copy the resulting `Code.js` into the Apps Script project (or push with `clasp` if configured).
3. In Apps Script: **Deploy → Manage deployments → Edit → Version: New version → Deploy**. Execute-as must be the owner/me and access must allow the intended users; the frontend calls the deployment with `text/plain` POSTs to avoid CORS preflight.
4. If the deployment URL changed, update `GAS_URL` in **all three** frontend files and recompile:
   - `src/frontend/Auth/loginBridge.ts`
   - `src/frontend/shared/auth.ts`
   - `src/frontend/shared/sheetsApi.ts`
   
   ```bash
   npx tsc -p tsconfig.frontend.json
   ```
5. Hard-refresh the browser (Ctrl+F5) so cached modules are replaced, then sign in and smoke-test one read and one write.

A mismatch between these URLs and the deployment that actually runs the current `Code.ts` causes login/mutation failures that look like bad credentials — always confirm which deployment the compiled JS is calling.

## Payroll Cycle Workflow

The portal follows five stages, mirrored in the sidebar navigation:

1. **Master Data & Setup** (`Modules/Master_Data`) — employees, pay components, compensation rates, schedules and schedule history, custom breaks, holidays, settings, and Access user management.
2. **Attendance & DTR** (`Modules/Attendance_DTR`) — time entry capture, biometric punch sync/deduplication against `Time_Entries`, and DTR encoding per cutoff.
3. **DTR Audit & Disputes** (`Modules/DTR_Audit`) — audit and adjust DTR records and resolve `TimeEntry_Dispute` filings before payroll.
4. **Payroll Generation & Locking** (`Modules/Payroll_Generation`) — compute the semi-monthly payroll run and lock it. Once a run is locked, the backend rejects mutations touching guarded tables (`Time_Entries`, `TimeEntry_Dispute`, `Overtime`) for locked cutoffs.
5. **Reports & Payslips** (`Modules/Reports_Payslips`) — generated-payroll reports and payslip views/printing.

Access to stages is role-gated in the frontend (read-only for `HR`) and enforced again in the backend mutation endpoints (`FINANCE` permission required, `Logs` excepted).

## Operational Notes

- **Sessions:** 6 hours (ScriptCache TTL). Expired tokens receive `UNAUTHORIZED` from mutation endpoints; the frontend redirects to Login and clears storage.
- **Cache invalidation:** clients revalidate tables against the `Updates` tracker; if data looks stale, `PayrollStore.invalidateTable()` or a hard refresh forces a refetch.
- **Protected pages** redirect to `Auth/Login.html` immediately via an inline `<head>` guard when no `ejdi_token`/`ejdi_role` session exists — this is intentional zero-flash behavior, not an error.
