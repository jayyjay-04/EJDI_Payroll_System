const SESSION_TTL_SECONDS = 21600; // 6 hours
const WRITE_ALLOWED_ROLES = ["Admin", "Dev", "FINANCE"];
const GAS_PAGE_MAP: Record<string, string> = {
  Login: "Login",
  Landing_Page: "Landing_Page",
  Master_Data: "Master_Data",
  Attendance_DTR: "Attendance_DTR",
  DTR_Audit: "DTR_Audit",
  Payroll_Generation: "Payroll_Generation",
  Reports_Payslips: "Reports_Payslips",
};

/**
 * Web App GET entry point: serves JSON table reads (?action=getTable|getAll)
 * or renders the requested HTML page (?page=..., defaulting to Login).
 */
function doGet(
  e: GoogleAppsScript.Events.DoGet
): GoogleAppsScript.HTML.HtmlOutput | GoogleAppsScript.Content.TextOutput {
  const action = String(e?.parameter?.action ?? "");
  if (action === "getTable" || action === "getAll") {
    return handleSheetReadRequest(e);
  }

  const rawPage = String(e?.parameter?.page ?? "Login").trim();
  const pageFile = GAS_PAGE_MAP[rawPage] || "Login";
  let gasAppUrl = "";
  let sessionToken = "";
  try {
    gasAppUrl = ScriptApp.getService().getUrl() || "";
  } catch {
    gasAppUrl = "";
  }

  // Validate the URL ?token= against server-side CacheService and inject the full
  // verified session (role, permission, email, employeeId, token) into the template.
  const urlToken = String(e?.parameter?.token ?? "").trim();
  const verifiedSession = urlToken && getSessionFromToken(urlToken) ? urlToken : "";
  const verifiedPayload = verifiedSession ? getSessionFromToken(verifiedSession) : null;
  const sessionJson = verifiedPayload
    ? JSON.stringify({ ...verifiedPayload, token: verifiedSession, user: verifiedPayload.email })
    : "null";

  const template = HtmlService.createTemplateFromFile(pageFile);
  (template as unknown as { gasAppUrl: string; sessionToken: string; sessionJson: string }).gasAppUrl = gasAppUrl;
  (template as unknown as { gasAppUrl: string; sessionToken: string; sessionJson: string }).sessionToken = verifiedSession;
  (template as unknown as { gasAppUrl: string; sessionToken: string; sessionJson: string }).sessionJson = sessionJson;
  return template
    .evaluate()
    .setTitle("EJDI Payroll System")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}

interface SessionPayload {
  role: string;
  permission: "FINANCE" | "HR";
  email: string;
  employeeId: number | null;
}

/**
 * Maps Access sheet roles (Admin, Dev, Manager) to frontend permission tiers.
 */
function mapRoleToPermission(role: string): "FINANCE" | "HR" {
  return WRITE_ALLOWED_ROLES.indexOf(role) !== -1 ? "FINANCE" : "HR";
}

/**
 * Generates a short-lived session token stored in ScriptCache.
 */
function createSessionToken(session: SessionPayload): string {
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put(
    `session_${token}`,
    JSON.stringify(session),
    SESSION_TTL_SECONDS
  );
  return token;
}

/**
 * Resolves and validates a client session token from ScriptCache.
 */
function getSessionFromToken(token: unknown): SessionPayload | null {
  const rawToken = String(token ?? "").trim();
  if (!rawToken) return null;
  const cached = CacheService.getScriptCache().get(`session_${rawToken}`);
  if (!cached) return null;
  try {
    return JSON.parse(cached) as SessionPayload;
  } catch {
    return null;
  }
}

/**
 * Computes the SHA-256 digest of a string as a lowercase 64-character hex string.
 */
function sha256Hex(input: string): string {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8
  );
  return digest
    .map((byte) => (byte & 0xff).toString(16).padStart(2, "0"))
    .join("");
}

/**
 * One-time migration utility: replaces every plaintext password in the Access
 * sheet with its SHA-256 hex digest. Safe to re-run; cells that already hold a
 * 64-character hex digest are left unchanged. Run this from the Apps Script
 * editor before deploying a backend build that expects hashed passwords.
 */
function hashExistingAccessPasswords(): void {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const accessSheet = ss.getSheetByName("Access");
  if (!accessSheet) return;

  const lastRow = accessSheet.getLastRow();
  if (lastRow < 2) return;

  const headers = (
    accessSheet.getRange(1, 1, 1, accessSheet.getLastColumn()).getValues()[0] || []
  ).map((h) => String(h ?? "").trim());
  const passCol = headers.indexOf("Password");
  if (passCol === -1) return;

  const range = accessSheet.getRange(2, passCol + 1, lastRow - 1, 1);
  const values = range.getValues();
  for (let i = 0; i < values.length; i++) {
    const cell = String(values[i][0] ?? "");
    if (!cell.trim()) continue;
    if (/^[a-f0-9]{64}$/i.test(cell.trim())) continue;
    values[i][0] = sha256Hex(cell);
  }
  range.setValues(values);
}

/**
 * Formats a Date as Asia/Manila wall time (YYYY-MM-DD HH:mm:ss) for spreadsheet timestamp columns.
 */
function formatManilaTimestamp(date: Date): string {
  return Utilities.formatDate(date, "Asia/Manila", "yyyy-MM-dd HH:mm:ss");
}

/**
 * Minimal structural view of a sheet used by the row serializer.
 */
interface SheetLike {
  getLastRow(): number;
  getLastColumn(): number;
  getRange(row: number, column: number, numRows: number, numCols: number): { getValues(): unknown[][] };
}

/**
 * Serializes a sheet as header-keyed row objects, formatting Date cells as
 * Asia/Manila wall-time strings so clients never receive raw UTC instants.
 */
function sheetToRows(sheet: SheetLike): Record<string, unknown>[] {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return [];

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = (values[0] || []).map((h) => String(h ?? "").trim());
  const rows: Record<string, unknown>[] = [];

  for (let i = 1; i < values.length; i++) {
    const raw = values[i] || [];
    if (raw.every((cell) => cell === "" || cell === null || cell === undefined)) continue;
    const row: Record<string, unknown> = {};
    headers.forEach((header, col) => {
      if (!header) return;
      const cell = raw[col];
      row[header] = cell instanceof Date ? formatManilaTimestamp(cell) : cell;
    });
    rows.push(row);
  }

  return rows;
}

/**
 * Handles getTable and getAll read requests as JSON row payloads.
 * Blocks direct GET access to the Access sheet so passwords are never exposed.
 */
function handleSheetReadRequest(e: GoogleAppsScript.Events.DoGet): GoogleAppsScript.Content.TextOutput {
  const output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const action = String(e.parameter?.action ?? "");

    if (action === "getAll") {
      const data: Record<string, unknown[]> = {};
      ss.getSheets().forEach((sheet) => {
        if (sheet.getName() === "Access") return;
        data[sheet.getName()] = sheetToRows(sheet);
      });
      output.setContent(JSON.stringify({ ok: true, data }));
      return output;
    }

    const table = String(e.parameter?.table ?? "").trim();
    if (!table) {
      output.setContent(JSON.stringify({ ok: false, error: "Missing table" }));
      return output;
    }

    if (table === "Access") {
      output.setContent(JSON.stringify({ ok: false, error: "Access denied" }));
      return output;
    }

    const sheet = ss.getSheetByName(table);
    if (!sheet) {
      output.setContent(JSON.stringify({ ok: false, error: `Sheet not found: ${table}` }));
      return output;
    }

    output.setContent(JSON.stringify({ ok: true, table, rows: sheetToRows(sheet) }));
  } catch (err) {
    output.setContent(JSON.stringify({ ok: false, error: String(err) }));
  }

  return output;
}

/**
 * Stamps the Updates tracker after a successful client mutation.
 */
function stampUpdatesTable(table: string, updatedBy: string): void {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const updatesSheet = ss.getSheetByName("Updates");
    if (!updatesSheet) return;

    const lastCol = updatesSheet.getLastColumn();
    if (lastCol < 1) return;
    const headers = updatesSheet
      .getRange(1, 1, 1, lastCol)
      .getValues()[0]
      .map((h) => String(h ?? "").trim());
    const tableCol = headers.indexOf("Table");
    const byCol = headers.indexOf("UpdatedBy");
    const tsCol = headers.indexOf("TimeStamp");
    if (tableCol === -1 || byCol === -1 || tsCol === -1) return;

    const timestamp = formatManilaTimestamp(new Date());
    const values = updatesSheet.getDataRange().getValues();
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][tableCol] ?? "").trim() === table) {
        foundRow = i + 1;
        break;
      }
    }

    if (foundRow > 0) {
      updatesSheet.getRange(foundRow, byCol + 1).setValue(updatedBy);
      updatesSheet.getRange(foundRow, tsCol + 1).setValue(timestamp);
    } else {
      const rowValues = headers.map((header) => {
        if (header === "Table") return table;
        if (header === "UpdatedBy") return updatedBy;
        if (header === "TimeStamp") return timestamp;
        return "";
      });
      updatesSheet.appendRow(rowValues);
    }
  } catch (err) {
    void err;
    return;
  }
}

const ACTION_BY_ALIASES = ["actionby", "performedby", "updatedby", "user", "email"];

function normalizeHeader(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");
}

/**
 * Finds the column that stores the audit "Action By" identity among common header
 * spellings (Action By / ActionBy / Performed By / UpdatedBy / User / Email).
 */
function findActionByColumn(headers: string[]): number {
  for (const p of ["actionby", "performedby"]) {
    const idx = headers.findIndex((h) => normalizeHeader(h) === p);
    if (idx !== -1) return idx;
  }
  for (const a of ACTION_BY_ALIASES) {
    const idx = headers.findIndex((h) => normalizeHeader(h) === a);
    if (idx !== -1) return idx;
  }
  return -1;
}

function isEmptyActionBy(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  const s = String(value).trim();
  return s === "" || s.toLowerCase() === "undefined" || s.toLowerCase() === "null";
}

/**
 * Reads the action-by value from a row, trying the exact header then common alias keys.
 */
function pickActionByValue(row: Record<string, unknown>, header: string): unknown {
  if (header in row && !isEmptyActionBy(row[header])) return row[header];
  for (const key of Object.keys(row)) {
    if (ACTION_BY_ALIASES.indexOf(normalizeHeader(key)) !== -1) {
      const v = row[key];
      if (!isEmptyActionBy(v)) return v;
    }
  }
  return undefined;
}

/**
 * Resolves the Logs action-by value: honors a provided non-empty value, otherwise
 * stamps the server-verified session identity (never "undefined"/blank).
 */
function resolveActionByValue(
  row: Record<string, unknown>,
  header: string,
  actorLabel: string
): unknown {
  const provided = pickActionByValue(row, header);
  return isEmptyActionBy(provided) ? actorLabel : provided;
}

/**
 * Builds a safe "email (role)" label from the server-verified session.
 */
function sessionActorLabel(session: SessionPayload | null): string {
  if (!session) return "System";
  const email = String(session.email ?? "").trim();
  const role = String(session.role ?? "").trim();
  if (email) return `${email} (${role || "User"})`;
  if (role) return role;
  return "System";
}

/**
 * Applies an append, update, or replace mutation to a sheet by mapping
 * object keys onto the sheet header order. For the Logs table it stamps the
 * Action By column with the server-verified actor when the incoming value is
 * empty or "undefined".
 */
function applySheetMutation(
  payload: Record<string, unknown>,
  actorLabel?: string
): { ok: boolean; error?: string } {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const table = String(payload.table ?? "").trim();
  if (!table) return { ok: false, error: "Missing table" };
  if (table === "Access") return { ok: false, error: "Access table is protected" };

  const sheet = ss.getSheetByName(table);
  if (!sheet) return { ok: false, error: `Sheet not found: ${table}` };

  const lastCol = sheet.getLastColumn();
  if (lastCol < 1) return { ok: false, error: `Sheet has no headers: ${table}` };
  const headers = sheet
    .getRange(1, 1, 1, lastCol)
    .getValues()[0]
    .map((h) => String(h ?? "").trim());

  const isLogs = table === "Logs";
  const actionByCol = isLogs ? findActionByColumn(headers) : -1;
  const useActor = Boolean(isLogs && actorLabel);

  const toRowValues = (row: Record<string, unknown>): unknown[] =>
    headers.map((header, col) => {
      if (useActor && col === actionByCol) {
        return resolveActionByValue(row, header, actorLabel as string);
      }
      return header in row ? row[header] : "";
    });

  if (payload.action === "appendRow") {
    const row = (payload.row ?? {}) as Record<string, unknown>;
    sheet.appendRow(toRowValues(row) as unknown as string[]);
    return { ok: true };
  }

  if (payload.action === "updateRow") {
    const keyColumn = String(payload.keyColumn ?? "").trim();
    const keyValue = payload.keyValue;
    const row = (payload.row ?? {}) as Record<string, unknown>;
    const keyIndex = headers.indexOf(keyColumn);
    if (keyIndex === -1) return { ok: false, error: `Key column not found: ${keyColumn}` };

    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return { ok: false, error: "Row not found" };

    const values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][keyIndex] ?? "") === String(keyValue ?? "")) {
        headers.forEach((header, col) => {
          const isActionCol = useActor && col === actionByCol;
          const provides = isActionCol ? true : header in row;
          if (provides) {
            const value = isActionCol
              ? resolveActionByValue(row, header, actorLabel as string)
              : row[header];
            sheet.getRange(i + 2, col + 1).setValue(value as string | number | boolean);
          }
        });
        return { ok: true };
      }
    }
    return { ok: false, error: "Row not found" };
  }

  if (payload.action === "replaceTable") {
    const rows = (payload.rows ?? []) as Record<string, unknown>[];
    const oldLastRow = sheet.getLastRow();

    if (rows.length > 0) {
      sheet
        .getRange(2, 1, rows.length, lastCol)
        .setValues(rows.map(toRowValues) as unknown as string[][]);
    }
    if (oldLastRow > rows.length + 1) {
      sheet.getRange(rows.length + 2, 1, oldLastRow - (rows.length + 1), lastCol).clearContent();
    }
    return { ok: true };
  }

  return { ok: false, error: `Unsupported action: ${String(payload.action ?? "")}` };
}

interface BackendCutoffConfig {
  c1Start: number;
  c1End: number;
  c2Start: number;
  c2End: number;
}

function getBackendCutoffConfig(): BackendCutoffConfig {
  const cfg: BackendCutoffConfig = { c1Start: 11, c1End: 25, c2Start: 26, c2End: 10 };
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Settings");
    if (!sheet) return cfg;
    const clamp = (v: unknown, fb: number): number => {
      const n = Math.floor(Number(v));
      return Number.isFinite(n) && n >= 1 && n <= 31 ? n : fb;
    };
    for (const row of sheetToRows(sheet)) {
      const param = String(row["Parameter"] ?? "").trim();
      if (param === "Cutoff_1_Start") cfg.c1Start = clamp(row["Value"], cfg.c1Start);
      else if (param === "Cutoff_1_End") cfg.c1End = clamp(row["Value"], cfg.c1End);
      else if (param === "Cutoff_2_Start") cfg.c2Start = clamp(row["Value"], cfg.c2Start);
      else if (param === "Cutoff_2_End") cfg.c2End = clamp(row["Value"], cfg.c2End);
    }
  } catch (err) {
    void err;
  }
  return cfg;
}

function dateToBackendCutoffKey(dateStr: string, cfg: BackendCutoffConfig): string {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  const y = Number(match[1]);
  const m = Number(match[2]);
  const day = Number(match[3]);

  if (cfg.c1End >= cfg.c1Start) {
    if (day >= cfg.c1Start && day <= cfg.c1End) return `${y}-${String(m).padStart(2, "0")}-01`;
  } else if (day >= cfg.c1Start) {
    return `${y}-${String(m).padStart(2, "0")}-01`;
  } else if (day <= cfg.c1End) {
    const prev = new Date(y, m - 2, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-01`;
  }

  if (cfg.c2End >= cfg.c2Start) {
    if (day >= cfg.c2Start && day <= cfg.c2End) return `${y}-${String(m).padStart(2, "0")}-16`;
  } else {
    if (day >= cfg.c2Start) return `${y}-${String(m).padStart(2, "0")}-16`;
    if (day <= cfg.c2End) {
      const prev = new Date(y, m - 2, 1);
      return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-16`;
    }
  }

  return day < cfg.c2Start
    ? `${y}-${String(m).padStart(2, "0")}-01`
    : `${y}-${String(m).padStart(2, "0")}-16`;
}

/**
 * Collects the semi-monthly cutoff keys locked by Generated_Payroll runs,
 * reading both legacy SSID keys and human-readable Period labels.
 */
function getLockedCutoffKeys(): Set<string> {
  const keys = new Set<string>();
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Generated_Payroll");
    if (!sheet) return keys;
    const cfg = getBackendCutoffConfig();

    const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    for (const row of sheetToRows(sheet)) {
      const texts = [String(row["SSID"] ?? ""), String(row["Period"] ?? "")];
      for (const text of texts) {
        const iso = text.match(/(\d{4}-\d{2}-(01|16))/);
        if (iso) keys.add(iso[1]);

        const compact = text.match(/(\d{4})(\d{2})(01|16)/);
        if (compact) keys.add(`${compact[1]}-${compact[2]}-${compact[3]}`);

        const label = text.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*?(\d{4})/);
        if (label) {
          const monthIndex = monthNames.indexOf(label[1].toLowerCase());
          if (monthIndex >= 0) {
            const startIso = `${label[3]}-${String(monthIndex + 1).padStart(2, "0")}-${String(
              Number(label[2])
            ).padStart(2, "0")}`;
            const mapped = dateToBackendCutoffKey(startIso, cfg);
            if (mapped) keys.add(mapped);
          }
        }
      }
    }
  } catch (err) {
    void err;
    return keys;
  }
  return keys;
}

/**
 * Extracts the semi-monthly cutoff keys touched by a mutation payload's dates.
 */
function payloadCutoffKeys(payload: Record<string, unknown>): Set<string> {
  const keys = new Set<string>();
  const cfg = getBackendCutoffConfig();

  const visit = (item: unknown): void => {
    if (!item || typeof item !== "object") return;
    const record = item as Record<string, unknown>;
    for (const field of ["Date", "Time Entry"]) {
      const raw = record[field];
      if (typeof raw !== "string" || !raw.trim()) continue;
      const iso = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
      let dateStr = iso ? iso[1] : "";
      if (!dateStr) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          dateStr = Utilities.formatDate(parsed, "Asia/Manila", "yyyy-MM-dd");
        }
      }
      if (dateStr) {
        const mapped = dateToBackendCutoffKey(dateStr, cfg);
        if (mapped) keys.add(mapped);
      }
    }
  };

  visit(payload["row"]);
  const rows = payload["rows"];
  if (Array.isArray(rows)) rows.forEach(visit);
  return keys;
}

/**
 * Tracks direct edits made inside Google Sheets and stamps the Updates tab
 * so clients can revalidate cached tables when remote timestamps change.
 */
function onEdit(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  const sheet = e?.source?.getActiveSheet();
  if (!sheet) return;

  const tableName = sheet.getName();
  if (tableName === "Updates" || tableName === "Logs" || tableName === "Access") return;

  const updatesSheet = e.source.getSheetByName("Updates");
  if (!updatesSheet) return;

  const dataRange = updatesSheet.getDataRange();
  const values = dataRange.getValues();
  const headerRow = values[0] || [];
  const tableCol = headerRow.indexOf("Table");
  const byCol = headerRow.indexOf("UpdatedBy");
  const tsCol = headerRow.indexOf("TimeStamp");

  if (tableCol === -1 || byCol === -1 || tsCol === -1) return;

  const email = Session.getActiveUser().getEmail() || "SheetEditor";
  const timestamp = formatManilaTimestamp(new Date());

  let foundRow = -1;
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][tableCol] ?? "").trim() === tableName) {
      foundRow = i + 1;
      break;
    }
  }

  if (foundRow > 0) {
    updatesSheet.getRange(foundRow, byCol + 1).setValue(email);
    updatesSheet.getRange(foundRow, tsCol + 1).setValue(timestamp);
  } else {
    const rowValues = headerRow.map((header) => {
      const name = String(header ?? "").trim();
      if (name === "Table") return tableName;
      if (name === "UpdatedBy") return email;
      if (name === "TimeStamp") return timestamp;
      return "";
    });
    updatesSheet.appendRow(rowValues);
  }
}

/**
 * Server-side entry point for authentication, session management, and RBAC-guarded mutations.
 */
function doPost(e: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  const output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    const payload = JSON.parse(e.postData.contents || "{}");

    // 1. Credential verification (Role + Email/Employee ID + Password)
    if (payload.action === "verifyLogin") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const accessSheet = ss.getSheetByName("Access");
      if (!accessSheet) {
        output.setContent(JSON.stringify({ ok: false, error: "Access sheet missing" }));
        return output;
      }
      const values = accessSheet.getDataRange().getValues();
      const header = values[0] || [];
      const accessCol = header.indexOf("Access");
      const emailCol = header.indexOf("Email");
      const empIdCol = header.indexOf("Employee ID");
      const passCol = header.indexOf("Password");

      if (accessCol === -1 || emailCol === -1 || passCol === -1) {
        output.setContent(JSON.stringify({ ok: false, error: "Access sheet missing required columns" }));
        return output;
      }

      const role = String(payload.role ?? "").trim();
      const identifier = String(payload.email ?? "").trim().toLowerCase();
      const password = String(payload.password ?? "");
      const hashedPassword = password.length > 0 ? sha256Hex(password) : "";

      for (let i = 1; i < values.length; i++) {
        const rowRole = String(values[i][accessCol] ?? "").trim();
        const rowEmail = String(values[i][emailCol] ?? "").trim().toLowerCase();
        const rowEmpId = empIdCol >= 0 ? String(values[i][empIdCol] ?? "").trim().toLowerCase() : "";
        const rowPass = String(values[i][passCol] ?? "");

        const idMatches = identifier === rowEmail || (rowEmpId !== "" && identifier === rowEmpId);
        if (password.length > 0 && rowRole === role && idMatches && hashedPassword === rowPass.toLowerCase()) {
          const rawEmp = empIdCol >= 0 ? values[i][empIdCol] : null;
          const employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
          const permission = mapRoleToPermission(rowRole);
          const session: SessionPayload = {
            role: rowRole,
            permission,
            email: String(values[i][emailCol] ?? identifier).trim(),
            employeeId,
          };
          const token = createSessionToken(session);
          output.setContent(
            JSON.stringify({ ok: true, authorized: true, token, ...session })
          );
          return output;
        }
      }

      output.setContent(JSON.stringify({ ok: true, authorized: false }));
      return output;
    }

    // 2. Google Identity email verification (Admin auto-login, Manager/Dev password lock)
    if (payload.action === "verifyGoogleEmail") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const accessSheet = ss.getSheetByName("Access");
      if (!accessSheet) {
        output.setContent(JSON.stringify({ ok: false, error: "Access sheet missing" }));
        return output;
      }
      const email = String(payload.email ?? "").trim().toLowerCase();
      const rows = sheetToRows(accessSheet);
      const match = rows.find((r) => String(r["Email"] ?? "").trim().toLowerCase() === email);

      if (!match) {
        output.setContent(JSON.stringify({ ok: true, found: false }));
        return output;
      }

      const rowRole = String(match["Access"] ?? "").trim();
      const rawEmp = match["Employee ID"];
      const employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
      const permission = mapRoleToPermission(rowRole);

      if (rowRole === "Admin") {
        const session: SessionPayload = {
          role: rowRole,
          permission,
          email: String(match["Email"] ?? email).trim(),
          employeeId,
        };
        const token = createSessionToken(session);
        output.setContent(
          JSON.stringify({ ok: true, found: true, autoAuthorized: true, token, ...session })
        );
        return output;
      }

      output.setContent(
        JSON.stringify({
          ok: true,
          found: true,
          autoAuthorized: false,
          role: rowRole,
          email: String(match["Email"] ?? email).trim(),
        })
      );
      return output;
    }

    // 3. Session logout
    if (payload.action === "logout") {
      const rawToken = String(payload.token ?? "").trim();
      if (rawToken) {
        CacheService.getScriptCache().remove(`session_${rawToken}`);
      }
      output.setContent(JSON.stringify({ ok: true }));
      return output;
    }

    // 4. RBAC-guarded table mutations
    if (payload.action === "appendRow" || payload.action === "updateRow" || payload.action === "replaceTable") {
      const session = getSessionFromToken(payload.token);
      if (!session) {
        output.setContent(
          JSON.stringify({ ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." })
        );
        return output;
      }

      const table = String(payload.table ?? "");
      if (table !== "Logs" && session.permission !== "FINANCE") {
        output.setContent(
          JSON.stringify({ ok: false, error: `FORBIDDEN: ${session.role} role has read-only access.` })
        );
        return output;
      }

      const guarded = ["Time_Entries", "TimeEntry_Dispute", "Overtime"];
      if (guarded.indexOf(table) !== -1) {
        const freezeCheck = isCutoffLocked(payload);
        if (freezeCheck.locked) {
          output.setContent(JSON.stringify({ ok: false, error: "Cutoff Locked" }));
          return output;
        }
      }

      const applied = applySheetMutation(payload, sessionActorLabel(session));
      if (!applied.ok) {
        output.setContent(JSON.stringify({ ok: false, error: applied.error ?? "Mutation failed" }));
        return output;
      }

      stampUpdatesTable(table, `${session.email} (${session.role})`);
      output.setContent(JSON.stringify({ ok: true, timestamp: formatManilaTimestamp(new Date()) }));
      return output;
    }

    output.setContent(JSON.stringify({ ok: true }));
    return output;
  } catch (err) {
    output.setContent(JSON.stringify({ ok: false, error: String(err) }));
    return output;
  }
}

/**
 * Checks Generated_Payroll locked runs against the cutoff dates a mutation touches.
 */
function isCutoffLocked(payload: Record<string, unknown>): { locked: boolean } {
  const lockedKeys = getLockedCutoffKeys();
  if (lockedKeys.size === 0) return { locked: false };

  let locked = false;
  payloadCutoffKeys(payload).forEach((key) => {
    if (lockedKeys.has(key)) locked = true;
  });
  return { locked };
}

/**
 * Validates a session token against server-side CacheService.
 * Returns the session payload or null when invalid/expired.
 */
function validateServerSession(token: string): SessionPayload | null {
  if (!token) return null;
  return getSessionFromToken(token);
}

/**
 * Server handler for google.script.run: fetches all Google Sheet tabs as JSON.
 */
function serverGetAll(token: string): { ok: boolean; data?: Record<string, unknown[]>; error?: string } {
  const session = validateServerSession(token);
  if (!session) {
    return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
  }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const data: Record<string, unknown[]> = {};
    ss.getSheets().forEach((sheet) => {
      if (sheet.getName() === "Access") return;
      data[sheet.getName()] = sheetToRows(sheet);
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Server handler for google.script.run: fetches rows from one named sheet tab.
 */
function serverGetTable(
  token: string,
  tableName: string
): { ok: boolean; table?: string; rows?: unknown[]; error?: string } {
  const session = validateServerSession(token);
  if (!session) {
    return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
  }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (String(tableName) === "Access") {
      return { ok: false, error: "Access denied" };
    }
    const sheet = ss.getSheetByName(String(tableName));
    if (!sheet) {
      return { ok: false, error: `Sheet not found: ${tableName}` };
    }
    return { ok: true, table: String(tableName), rows: sheetToRows(sheet) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Server handler for google.script.run: fetches the Access sheet with the Password
 * column stripped from every row. Session-guarded. Direct serverGetTable("Access")
 * and serverGetAll() remain blocked; use this function for safe access-control reads.
 */
function serverGetAccessSafe(
  token: string
): { ok: boolean; table?: string; rows?: Record<string, unknown>[]; error?: string } {
  const session = validateServerSession(token);
  if (!session) {
    return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
  }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Access");
    if (!sheet) {
      return { ok: false, error: "Sheet not found: Access" };
    }
    const rows = sheetToRows(sheet) as Record<string, unknown>[];
    // Strip the Password column so credentials are never exposed to the client.
    const safeRows = rows.map((row) => {
      const safe: Record<string, unknown> = {};
      for (const key of Object.keys(row)) {
        if (key === "Password") continue;
        safe[key] = row[key];
      }
      return safe;
    });
    return { ok: true, table: "Access", rows: safeRows };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Server handler for google.script.run: appends a row to a sheet tab.
 */
function serverAppendRow(
  token: string,
  payload: Record<string, unknown>
): { ok: boolean; timestamp?: string; error?: string } {
  const session = validateServerSession(token);
  if (!session) {
    return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
  }
  try {
    const table = String(payload.table ?? "");
    if (table !== "Logs" && session.permission !== "FINANCE") {
      return { ok: false, error: `FORBIDDEN: ${session.role} role has read-only access.` };
    }
    const guarded = ["Time_Entries", "TimeEntry_Dispute", "Overtime"];
    if (guarded.indexOf(table) !== -1) {
      if (isCutoffLocked(payload).locked) {
        return { ok: false, error: "Cutoff Locked" };
      }
    }
    const applied = applySheetMutation({ ...payload, action: "appendRow" }, sessionActorLabel(session));
    if (!applied.ok) {
      return { ok: false, error: applied.error ?? "Mutation failed" };
    }
    stampUpdatesTable(table, `${session.email} (${session.role})`);
    return { ok: true, timestamp: formatManilaTimestamp(new Date()) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Server handler for google.script.run: updates a row in a sheet tab.
 */
function serverUpdateRow(
  token: string,
  payload: Record<string, unknown>
): { ok: boolean; timestamp?: string; error?: string } {
  const session = validateServerSession(token);
  if (!session) {
    return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
  }
  try {
    const table = String(payload.table ?? "");
    if (table !== "Logs" && session.permission !== "FINANCE") {
      return { ok: false, error: `FORBIDDEN: ${session.role} role has read-only access.` };
    }
    const guarded = ["Time_Entries", "TimeEntry_Dispute", "Overtime"];
    if (guarded.indexOf(table) !== -1) {
      if (isCutoffLocked(payload).locked) {
        return { ok: false, error: "Cutoff Locked" };
      }
    }
    const applied = applySheetMutation({ ...payload, action: "updateRow" }, sessionActorLabel(session));
    if (!applied.ok) {
      return { ok: false, error: applied.error ?? "Mutation failed" };
    }
    stampUpdatesTable(table, `${session.email} (${session.role})`);
    return { ok: true, timestamp: formatManilaTimestamp(new Date()) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Server handler for google.script.run: replaces table contents in a sheet tab.
 */
function serverReplaceTable(
  token: string,
  payload: Record<string, unknown>
): { ok: boolean; timestamp?: string; error?: string } {
  const session = validateServerSession(token);
  if (!session) {
    return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
  }
  try {
    const table = String(payload.table ?? "");
    if (table !== "Logs" && session.permission !== "FINANCE") {
      return { ok: false, error: `FORBIDDEN: ${session.role} role has read-only access.` };
    }
    const guarded = ["Time_Entries", "TimeEntry_Dispute", "Overtime"];
    if (guarded.indexOf(table) !== -1) {
      if (isCutoffLocked(payload).locked) {
        return { ok: false, error: "Cutoff Locked" };
      }
    }
    const applied = applySheetMutation({ ...payload, action: "replaceTable" }, sessionActorLabel(session));
    if (!applied.ok) {
      return { ok: false, error: applied.error ?? "Mutation failed" };
    }
    stampUpdatesTable(table, `${session.email} (${session.role})`);
    return { ok: true, timestamp: formatManilaTimestamp(new Date()) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Server handler for google.script.run: invalidates a session token server-side.
 */
function serverLogout(token: string): { ok: boolean; error?: string } {
  try {
    if (token) {
      CacheService.getScriptCache().remove(`session_${token}`);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}