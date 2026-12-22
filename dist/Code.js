"use strict";
const SESSION_TTL_SECONDS = 21600; // 6 hours
const WRITE_ALLOWED_ROLES = ["Admin", "Dev", "FINANCE"];
const GAS_PAGE_MAP = {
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
function doGet(e) {
    var _a, _b, _c;
    var _d, _e, _f;
    const action = String((_d = (_a = e === null || e === void 0 ? void 0 : e.parameter) === null || _a === void 0 ? void 0 : _a.action) !== null && _d !== void 0 ? _d : "");
    if (action === "getTable" || action === "getAll") {
        return handleSheetReadRequest(e);
    }
    const rawPage = String((_e = (_b = e === null || e === void 0 ? void 0 : e.parameter) === null || _b === void 0 ? void 0 : _b.page) !== null && _e !== void 0 ? _e : "Login").trim();
    const pageFile = GAS_PAGE_MAP[rawPage] || "Login";
    let gasAppUrl = "";
    let sessionToken = "";
    try {
        gasAppUrl = ScriptApp.getService().getUrl() || "";
    }
    catch {
        gasAppUrl = "";
    }
    // Validate the URL ?token= against server-side CacheService and inject the full
    // verified session (role, permission, email, employeeId, token) into the template.
    const urlToken = String((_f = (_c = e === null || e === void 0 ? void 0 : e.parameter) === null || _c === void 0 ? void 0 : _c.token) !== null && _f !== void 0 ? _f : "").trim();
    const verifiedSession = urlToken && getSessionFromToken(urlToken) ? urlToken : "";
    const verifiedPayload = verifiedSession ? getSessionFromToken(verifiedSession) : null;
    const sessionJson = verifiedPayload
        ? JSON.stringify({ ...verifiedPayload, token: verifiedSession, user: verifiedPayload.email })
        : "null";
    const template = HtmlService.createTemplateFromFile(pageFile);
    template.gasAppUrl = gasAppUrl;
    template.sessionToken = verifiedSession;
    template.sessionJson = sessionJson;
    return template
        .evaluate()
        .setTitle("EJDI Payroll System")
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
/**
 * Maps Access sheet roles (Admin, Dev, Manager) to frontend permission tiers.
 */
function mapRoleToPermission(role) {
    return WRITE_ALLOWED_ROLES.indexOf(role) !== -1 ? "FINANCE" : "HR";
}
/**
 * Generates a short-lived session token stored in ScriptCache.
 */
function createSessionToken(session) {
    const token = Utilities.getUuid();
    CacheService.getScriptCache().put(`session_${token}`, JSON.stringify(session), SESSION_TTL_SECONDS);
    return token;
}
/**
 * Resolves and validates a client session token from ScriptCache.
 */
function getSessionFromToken(token) {
    const rawToken = String(token !== null && token !== void 0 ? token : "").trim();
    if (!rawToken)
        return null;
    const cached = CacheService.getScriptCache().get(`session_${rawToken}`);
    if (!cached)
        return null;
    try {
        return JSON.parse(cached);
    }
    catch {
        return null;
    }
}
/**
 * Computes the SHA-256 digest of a string as a lowercase 64-character hex string.
 */
function sha256Hex(input) {
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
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
function hashExistingAccessPasswords() {
    var _a;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const accessSheet = ss.getSheetByName("Access");
    if (!accessSheet)
        return;
    const lastRow = accessSheet.getLastRow();
    if (lastRow < 2)
        return;
    const headers = (accessSheet.getRange(1, 1, 1, accessSheet.getLastColumn()).getValues()[0] || []).map((h) => String(h !== null && h !== void 0 ? h : "").trim());
    const passCol = headers.indexOf("Password");
    if (passCol === -1)
        return;
    const range = accessSheet.getRange(2, passCol + 1, lastRow - 1, 1);
    const values = range.getValues();
    for (let i = 0; i < values.length; i++) {
        const cell = String((_a = values[i][0]) !== null && _a !== void 0 ? _a : "");
        if (!cell.trim())
            continue;
        if (/^[a-f0-9]{64}$/i.test(cell.trim()))
            continue;
        values[i][0] = sha256Hex(cell);
    }
    range.setValues(values);
}
/**
 * Formats a Date as Asia/Manila wall time (YYYY-MM-DD HH:mm:ss) for spreadsheet timestamp columns.
 */
function formatManilaTimestamp(date) {
    return Utilities.formatDate(date, "Asia/Manila", "yyyy-MM-dd HH:mm:ss");
}
/**
 * Serializes a sheet as header-keyed row objects, formatting Date cells as
 * Asia/Manila wall-time strings so clients never receive raw UTC instants.
 */
function sheetToRows(sheet) {
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 1 || lastCol < 1)
        return [];
    const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
    const headers = (values[0] || []).map((h) => String(h !== null && h !== void 0 ? h : "").trim());
    const rows = [];
    for (let i = 1; i < values.length; i++) {
        const raw = values[i] || [];
        if (raw.every((cell) => cell === "" || cell === null || cell === undefined))
            continue;
        const row = {};
        headers.forEach((header, col) => {
            if (!header)
                return;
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
function handleSheetReadRequest(e) {
    var _a, _b;
    var _c, _d;
    const output = ContentService.createTextOutput();
    output.setMimeType(ContentService.MimeType.JSON);
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const action = String((_c = (_a = e.parameter) === null || _a === void 0 ? void 0 : _a.action) !== null && _c !== void 0 ? _c : "");
        if (action === "getAll") {
            const data = {};
            ss.getSheets().forEach((sheet) => {
                if (sheet.getName() === "Access")
                    return;
                data[sheet.getName()] = sheetToRows(sheet);
            });
            output.setContent(JSON.stringify({ ok: true, data }));
            return output;
        }
        const table = String((_d = (_b = e.parameter) === null || _b === void 0 ? void 0 : _b.table) !== null && _d !== void 0 ? _d : "").trim();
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
    }
    catch (err) {
        output.setContent(JSON.stringify({ ok: false, error: String(err) }));
    }
    return output;
}
/**
 * Stamps the Updates tracker after a successful client mutation.
 */
function stampUpdatesTable(table, updatedBy) {
    var _a;
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const updatesSheet = ss.getSheetByName("Updates");
        if (!updatesSheet)
            return;
        const lastCol = updatesSheet.getLastColumn();
        if (lastCol < 1)
            return;
        const headers = updatesSheet
            .getRange(1, 1, 1, lastCol)
            .getValues()[0]
            .map((h) => String(h !== null && h !== void 0 ? h : "").trim());
        const tableCol = headers.indexOf("Table");
        const byCol = headers.indexOf("UpdatedBy");
        const tsCol = headers.indexOf("TimeStamp");
        if (tableCol === -1 || byCol === -1 || tsCol === -1)
            return;
        const timestamp = formatManilaTimestamp(new Date());
        const values = updatesSheet.getDataRange().getValues();
        let foundRow = -1;
        for (let i = 1; i < values.length; i++) {
            if (String((_a = values[i][tableCol]) !== null && _a !== void 0 ? _a : "").trim() === table) {
                foundRow = i + 1;
                break;
            }
        }
        if (foundRow > 0) {
            updatesSheet.getRange(foundRow, byCol + 1).setValue(updatedBy);
            updatesSheet.getRange(foundRow, tsCol + 1).setValue(timestamp);
        }
        else {
            const rowValues = headers.map((header) => {
                if (header === "Table")
                    return table;
                if (header === "UpdatedBy")
                    return updatedBy;
                if (header === "TimeStamp")
                    return timestamp;
                return "";
            });
            updatesSheet.appendRow(rowValues);
        }
    }
    catch (err) {
        void err;
        return;
    }
}
const ACTION_BY_ALIASES = ["actionby", "performedby", "updatedby", "user", "email"];
function normalizeHeader(value) {
    return String(value !== null && value !== void 0 ? value : "").trim().toLowerCase().replace(/\s+/g, "");
}
/**
 * Finds the column that stores the audit "Action By" identity among common header
 * spellings (Action By / ActionBy / Performed By / UpdatedBy / User / Email).
 */
function findActionByColumn(headers) {
    for (const p of ["actionby", "performedby"]) {
        const idx = headers.findIndex((h) => normalizeHeader(h) === p);
        if (idx !== -1)
            return idx;
    }
    for (const a of ACTION_BY_ALIASES) {
        const idx = headers.findIndex((h) => normalizeHeader(h) === a);
        if (idx !== -1)
            return idx;
    }
    return -1;
}
function isEmptyActionBy(value) {
    if (value === undefined || value === null)
        return true;
    const s = String(value).trim();
    return s === "" || s.toLowerCase() === "undefined" || s.toLowerCase() === "null";
}
/**
 * Reads the action-by value from a row, trying the exact header then common alias keys.
 */
function pickActionByValue(row, header) {
    if (header in row && !isEmptyActionBy(row[header]))
        return row[header];
    for (const key of Object.keys(row)) {
        if (ACTION_BY_ALIASES.indexOf(normalizeHeader(key)) !== -1) {
            const v = row[key];
            if (!isEmptyActionBy(v))
                return v;
        }
    }
    return undefined;
}
/**
 * Resolves the Logs action-by value: honors a provided non-empty value, otherwise
 * stamps the server-verified session identity (never "undefined"/blank).
 */
function resolveActionByValue(row, header, actorLabel) {
    const provided = pickActionByValue(row, header);
    return isEmptyActionBy(provided) ? actorLabel : provided;
}
/**
 * Builds a safe "email (role)" label from the server-verified session.
 */
function sessionActorLabel(session) {
    var _a, _b;
    if (!session)
        return "System";
    const email = String((_a = session.email) !== null && _a !== void 0 ? _a : "").trim();
    const role = String((_b = session.role) !== null && _b !== void 0 ? _b : "").trim();
    if (email)
        return `${email} (${role || "User"})`;
    if (role)
        return role;
    return "System";
}
/**
 * Applies an append, update, or replace mutation to a sheet by mapping
 * object keys onto the sheet header order. For the Logs table it stamps the
 * Action By column with the server-verified actor when the incoming value is
 * empty or "undefined".
 */
function applySheetMutation(payload, actorLabel) {
    var _a, _b, _c, _d, _e, _f, _g;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const table = String((_a = payload.table) !== null && _a !== void 0 ? _a : "").trim();
    if (!table)
        return { ok: false, error: "Missing table" };
    if (table === "Access")
        return { ok: false, error: "Access table is protected" };
    const sheet = ss.getSheetByName(table);
    if (!sheet)
        return { ok: false, error: `Sheet not found: ${table}` };
    const lastCol = sheet.getLastColumn();
    if (lastCol < 1)
        return { ok: false, error: `Sheet has no headers: ${table}` };
    const headers = sheet
        .getRange(1, 1, 1, lastCol)
        .getValues()[0]
        .map((h) => String(h !== null && h !== void 0 ? h : "").trim());
    const isLogs = table === "Logs";
    const actionByCol = isLogs ? findActionByColumn(headers) : -1;
    const useActor = Boolean(isLogs && actorLabel);
    const toRowValues = (row) => headers.map((header, col) => {
        if (useActor && col === actionByCol) {
            return resolveActionByValue(row, header, actorLabel);
        }
        return header in row ? row[header] : "";
    });
    if (payload.action === "appendRow") {
        const row = ((_b = payload.row) !== null && _b !== void 0 ? _b : {});
        sheet.appendRow(toRowValues(row));
        return { ok: true };
    }
    if (payload.action === "updateRow") {
        const keyColumn = String((_c = payload.keyColumn) !== null && _c !== void 0 ? _c : "").trim();
        const keyValue = payload.keyValue;
        const row = ((_d = payload.row) !== null && _d !== void 0 ? _d : {});
        const keyIndex = headers.indexOf(keyColumn);
        if (keyIndex === -1)
            return { ok: false, error: `Key column not found: ${keyColumn}` };
        const lastRow = sheet.getLastRow();
        if (lastRow < 2)
            return { ok: false, error: "Row not found" };
        const values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
        for (let i = 0; i < values.length; i++) {
            if (String((_e = values[i][keyIndex]) !== null && _e !== void 0 ? _e : "") === String(keyValue !== null && keyValue !== void 0 ? keyValue : "")) {
                headers.forEach((header, col) => {
                    const isActionCol = useActor && col === actionByCol;
                    const provides = isActionCol ? true : header in row;
                    if (provides) {
                        const value = isActionCol
                            ? resolveActionByValue(row, header, actorLabel)
                            : row[header];
                        sheet.getRange(i + 2, col + 1).setValue(value);
                    }
                });
                return { ok: true };
            }
        }
        return { ok: false, error: "Row not found" };
    }
    if (payload.action === "replaceTable") {
        const rows = ((_f = payload.rows) !== null && _f !== void 0 ? _f : []);
        const oldLastRow = sheet.getLastRow();
        if (rows.length > 0) {
            sheet
                .getRange(2, 1, rows.length, lastCol)
                .setValues(rows.map(toRowValues));
        }
        if (oldLastRow > rows.length + 1) {
            sheet.getRange(rows.length + 2, 1, oldLastRow - (rows.length + 1), lastCol).clearContent();
        }
        return { ok: true };
    }
    return { ok: false, error: `Unsupported action: ${String((_g = payload.action) !== null && _g !== void 0 ? _g : "")}` };
}
function getBackendCutoffConfig() {
    var _a;
    const cfg = { c1Start: 11, c1End: 25, c2Start: 26, c2End: 10 };
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName("Settings");
        if (!sheet)
            return cfg;
        const clamp = (v, fb) => {
            const n = Math.floor(Number(v));
            return Number.isFinite(n) && n >= 1 && n <= 31 ? n : fb;
        };
        for (const row of sheetToRows(sheet)) {
            const param = String((_a = row["Parameter"]) !== null && _a !== void 0 ? _a : "").trim();
            if (param === "Cutoff_1_Start")
                cfg.c1Start = clamp(row["Value"], cfg.c1Start);
            else if (param === "Cutoff_1_End")
                cfg.c1End = clamp(row["Value"], cfg.c1End);
            else if (param === "Cutoff_2_Start")
                cfg.c2Start = clamp(row["Value"], cfg.c2Start);
            else if (param === "Cutoff_2_End")
                cfg.c2End = clamp(row["Value"], cfg.c2End);
        }
    }
    catch (err) {
        void err;
    }
    return cfg;
}
function dateToBackendCutoffKey(dateStr, cfg) {
    const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match)
        return "";
    const y = Number(match[1]);
    const m = Number(match[2]);
    const day = Number(match[3]);
    if (cfg.c1End >= cfg.c1Start) {
        if (day >= cfg.c1Start && day <= cfg.c1End)
            return `${y}-${String(m).padStart(2, "0")}-01`;
    }
    else if (day >= cfg.c1Start) {
        return `${y}-${String(m).padStart(2, "0")}-01`;
    }
    else if (day <= cfg.c1End) {
        const prev = new Date(y, m - 2, 1);
        return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-01`;
    }
    if (cfg.c2End >= cfg.c2Start) {
        if (day >= cfg.c2Start && day <= cfg.c2End)
            return `${y}-${String(m).padStart(2, "0")}-16`;
    }
    else {
        if (day >= cfg.c2Start)
            return `${y}-${String(m).padStart(2, "0")}-16`;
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
function getLockedCutoffKeys() {
    var _a, _b;
    const keys = new Set();
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName("Generated_Payroll");
        if (!sheet)
            return keys;
        const cfg = getBackendCutoffConfig();
        const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
        for (const row of sheetToRows(sheet)) {
            const texts = [String((_a = row["SSID"]) !== null && _a !== void 0 ? _a : ""), String((_b = row["Period"]) !== null && _b !== void 0 ? _b : "")];
            for (const text of texts) {
                const iso = text.match(/(\d{4}-\d{2}-(01|16))/);
                if (iso)
                    keys.add(iso[1]);
                const compact = text.match(/(\d{4})(\d{2})(01|16)/);
                if (compact)
                    keys.add(`${compact[1]}-${compact[2]}-${compact[3]}`);
                const label = text.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*?(\d{4})/);
                if (label) {
                    const monthIndex = monthNames.indexOf(label[1].toLowerCase());
                    if (monthIndex >= 0) {
                        const startIso = `${label[3]}-${String(monthIndex + 1).padStart(2, "0")}-${String(Number(label[2])).padStart(2, "0")}`;
                        const mapped = dateToBackendCutoffKey(startIso, cfg);
                        if (mapped)
                            keys.add(mapped);
                    }
                }
            }
        }
    }
    catch (err) {
        void err;
        return keys;
    }
    return keys;
}
/**
 * Extracts the semi-monthly cutoff keys touched by a mutation payload's dates.
 */
function payloadCutoffKeys(payload) {
    const keys = new Set();
    const cfg = getBackendCutoffConfig();
    const visit = (item) => {
        if (!item || typeof item !== "object")
            return;
        const record = item;
        for (const field of ["Date", "Time Entry"]) {
            const raw = record[field];
            if (typeof raw !== "string" || !raw.trim())
                continue;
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
                if (mapped)
                    keys.add(mapped);
            }
        }
    };
    visit(payload["row"]);
    const rows = payload["rows"];
    if (Array.isArray(rows))
        rows.forEach(visit);
    return keys;
}
/**
 * Tracks direct edits made inside Google Sheets and stamps the Updates tab
 * so clients can revalidate cached tables when remote timestamps change.
 */
function onEdit(e) {
    var _a;
    var _b;
    const sheet = (_a = e === null || e === void 0 ? void 0 : e.source) === null || _a === void 0 ? void 0 : _a.getActiveSheet();
    if (!sheet)
        return;
    const tableName = sheet.getName();
    if (tableName === "Updates" || tableName === "Logs" || tableName === "Access")
        return;
    const updatesSheet = e.source.getSheetByName("Updates");
    if (!updatesSheet)
        return;
    const dataRange = updatesSheet.getDataRange();
    const values = dataRange.getValues();
    const headerRow = values[0] || [];
    const tableCol = headerRow.indexOf("Table");
    const byCol = headerRow.indexOf("UpdatedBy");
    const tsCol = headerRow.indexOf("TimeStamp");
    if (tableCol === -1 || byCol === -1 || tsCol === -1)
        return;
    const email = Session.getActiveUser().getEmail() || "SheetEditor";
    const timestamp = formatManilaTimestamp(new Date());
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
        if (String((_b = values[i][tableCol]) !== null && _b !== void 0 ? _b : "").trim() === tableName) {
            foundRow = i + 1;
            break;
        }
    }
    if (foundRow > 0) {
        updatesSheet.getRange(foundRow, byCol + 1).setValue(email);
        updatesSheet.getRange(foundRow, tsCol + 1).setValue(timestamp);
    }
    else {
        const rowValues = headerRow.map((header) => {
            const name = String(header !== null && header !== void 0 ? header : "").trim();
            if (name === "Table")
                return tableName;
            if (name === "UpdatedBy")
                return email;
            if (name === "TimeStamp")
                return timestamp;
            return "";
        });
        updatesSheet.appendRow(rowValues);
    }
}
/**
 * Server-side entry point for authentication, session management, and RBAC-guarded mutations.
 */
function doPost(e) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q;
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
            const role = String((_a = payload.role) !== null && _a !== void 0 ? _a : "").trim();
            const identifier = String((_b = payload.email) !== null && _b !== void 0 ? _b : "").trim().toLowerCase();
            const password = String((_c = payload.password) !== null && _c !== void 0 ? _c : "");
            const hashedPassword = password.length > 0 ? sha256Hex(password) : "";
            for (let i = 1; i < values.length; i++) {
                const rowRole = String((_d = values[i][accessCol]) !== null && _d !== void 0 ? _d : "").trim();
                const rowEmail = String((_e = values[i][emailCol]) !== null && _e !== void 0 ? _e : "").trim().toLowerCase();
                const rowEmpId = empIdCol >= 0 ? String((_f = values[i][empIdCol]) !== null && _f !== void 0 ? _f : "").trim().toLowerCase() : "";
                const rowPass = String((_g = values[i][passCol]) !== null && _g !== void 0 ? _g : "");
                const idMatches = identifier === rowEmail || (rowEmpId !== "" && identifier === rowEmpId);
                if (password.length > 0 && rowRole === role && idMatches && hashedPassword === rowPass.toLowerCase()) {
                    const rawEmp = empIdCol >= 0 ? values[i][empIdCol] : null;
                    const employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
                    const permission = mapRoleToPermission(rowRole);
                    const session = {
                        role: rowRole,
                        permission,
                        email: String((_h = values[i][emailCol]) !== null && _h !== void 0 ? _h : identifier).trim(),
                        employeeId,
                    };
                    const token = createSessionToken(session);
                    output.setContent(JSON.stringify({ ok: true, authorized: true, token, ...session }));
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
            const email = String((_j = payload.email) !== null && _j !== void 0 ? _j : "").trim().toLowerCase();
            const rows = sheetToRows(accessSheet);
            const match = rows.find((r) => { var _a; return String((_a = r["Email"]) !== null && _a !== void 0 ? _a : "").trim().toLowerCase() === email; });
            if (!match) {
                output.setContent(JSON.stringify({ ok: true, found: false }));
                return output;
            }
            const rowRole = String((_k = match["Access"]) !== null && _k !== void 0 ? _k : "").trim();
            const rawEmp = match["Employee ID"];
            const employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
            const permission = mapRoleToPermission(rowRole);
            if (rowRole === "Admin") {
                const session = {
                    role: rowRole,
                    permission,
                    email: String((_l = match["Email"]) !== null && _l !== void 0 ? _l : email).trim(),
                    employeeId,
                };
                const token = createSessionToken(session);
                output.setContent(JSON.stringify({ ok: true, found: true, autoAuthorized: true, token, ...session }));
                return output;
            }
            output.setContent(JSON.stringify({
                ok: true,
                found: true,
                autoAuthorized: false,
                role: rowRole,
                email: String((_m = match["Email"]) !== null && _m !== void 0 ? _m : email).trim(),
            }));
            return output;
        }
        // 3. Session logout
        if (payload.action === "logout") {
            const rawToken = String((_o = payload.token) !== null && _o !== void 0 ? _o : "").trim();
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
                output.setContent(JSON.stringify({ ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." }));
                return output;
            }
            const table = String((_p = payload.table) !== null && _p !== void 0 ? _p : "");
            if (table !== "Logs" && session.permission !== "FINANCE") {
                output.setContent(JSON.stringify({ ok: false, error: `FORBIDDEN: ${session.role} role has read-only access.` }));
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
                output.setContent(JSON.stringify({ ok: false, error: (_q = applied.error) !== null && _q !== void 0 ? _q : "Mutation failed" }));
                return output;
            }
            stampUpdatesTable(table, `${session.email} (${session.role})`);
            output.setContent(JSON.stringify({ ok: true, timestamp: formatManilaTimestamp(new Date()) }));
            return output;
        }
        output.setContent(JSON.stringify({ ok: true }));
        return output;
    }
    catch (err) {
        output.setContent(JSON.stringify({ ok: false, error: String(err) }));
        return output;
    }
}
/**
 * Checks Generated_Payroll locked runs against the cutoff dates a mutation touches.
 */
function isCutoffLocked(payload) {
    const lockedKeys = getLockedCutoffKeys();
    if (lockedKeys.size === 0)
        return { locked: false };
    let locked = false;
    payloadCutoffKeys(payload).forEach((key) => {
        if (lockedKeys.has(key))
            locked = true;
    });
    return { locked };
}
/**
 * Validates a session token against server-side CacheService.
 * Returns the session payload or null when invalid/expired.
 */
function validateServerSession(token) {
    if (!token)
        return null;
    return getSessionFromToken(token);
}
/**
 * Server handler for google.script.run: fetches all Google Sheet tabs as JSON.
 */
function serverGetAll(token) {
    const session = validateServerSession(token);
    if (!session) {
        return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
    }
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const data = {};
        ss.getSheets().forEach((sheet) => {
            if (sheet.getName() === "Access")
                return;
            data[sheet.getName()] = sheetToRows(sheet);
        });
        return { ok: true, data };
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
/**
 * Server handler for google.script.run: fetches rows from one named sheet tab.
 */
function serverGetTable(token, tableName) {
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
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
/**
 * Server handler for google.script.run: fetches the Access sheet with the Password
 * column stripped from every row. Session-guarded. Direct serverGetTable("Access")
 * and serverGetAll() remain blocked; use this function for safe access-control reads.
 */
function serverGetAccessSafe(token) {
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
        const rows = sheetToRows(sheet);
        // Strip the Password column so credentials are never exposed to the client.
        const safeRows = rows.map((row) => {
            const safe = {};
            for (const key of Object.keys(row)) {
                if (key === "Password")
                    continue;
                safe[key] = row[key];
            }
            return safe;
        });
        return { ok: true, table: "Access", rows: safeRows };
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
/**
 * Server handler for google.script.run: appends a row to a sheet tab.
 */
function serverAppendRow(token, payload) {
    var _a, _b;
    const session = validateServerSession(token);
    if (!session) {
        return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
    }
    try {
        const table = String((_a = payload.table) !== null && _a !== void 0 ? _a : "");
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
            return { ok: false, error: (_b = applied.error) !== null && _b !== void 0 ? _b : "Mutation failed" };
        }
        stampUpdatesTable(table, `${session.email} (${session.role})`);
        return { ok: true, timestamp: formatManilaTimestamp(new Date()) };
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
/**
 * Server handler for google.script.run: updates a row in a sheet tab.
 */
function serverUpdateRow(token, payload) {
    var _a, _b;
    const session = validateServerSession(token);
    if (!session) {
        return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
    }
    try {
        const table = String((_a = payload.table) !== null && _a !== void 0 ? _a : "");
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
            return { ok: false, error: (_b = applied.error) !== null && _b !== void 0 ? _b : "Mutation failed" };
        }
        stampUpdatesTable(table, `${session.email} (${session.role})`);
        return { ok: true, timestamp: formatManilaTimestamp(new Date()) };
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
/**
 * Server handler for google.script.run: replaces table contents in a sheet tab.
 */
function serverReplaceTable(token, payload) {
    var _a, _b;
    const session = validateServerSession(token);
    if (!session) {
        return { ok: false, error: "UNAUTHORIZED: Session expired. Please log in again." };
    }
    try {
        const table = String((_a = payload.table) !== null && _a !== void 0 ? _a : "");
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
            return { ok: false, error: (_b = applied.error) !== null && _b !== void 0 ? _b : "Mutation failed" };
        }
        stampUpdatesTable(table, `${session.email} (${session.role})`);
        return { ok: true, timestamp: formatManilaTimestamp(new Date()) };
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
/**
 * Server handler for google.script.run: invalidates a session token server-side.
 */
function serverLogout(token) {
    try {
        if (token) {
            CacheService.getScriptCache().remove(`session_${token}`);
        }
        return { ok: true };
    }
    catch (err) {
        return { ok: false, error: String(err) };
    }
}
