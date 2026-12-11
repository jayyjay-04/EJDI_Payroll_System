"use strict";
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
/**
 * Applies an append, update, or replace mutation to a sheet by mapping
 * object keys onto the sheet header order.
 */
function applySheetMutation(payload) {
    var _a, _b, _c, _d, _e, _f, _g;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const table = String((_a = payload.table) !== null && _a !== void 0 ? _a : "").trim();
    if (!table)
        return { ok: false, error: "Missing table" };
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
    const toRowValues = (row) => headers.map((header) => (header in row ? row[header] : ""));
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
                    if (header in row) {
                        sheet.getRange(i + 2, col + 1).setValue(row[header]);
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
                        const day = Number(label[2]);
                        keys.add(`${label[3]}-${String(monthIndex + 1).padStart(2, "0")}-${day <= 15 ? "01" : "16"}`);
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
                const day = Number(dateStr.slice(8, 10));
                keys.add(`${dateStr.slice(0, 7)}-${day <= 15 ? "01" : "16"}`);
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
    if (tableName === "Updates" || tableName === "Logs")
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
 * Server-side entry point for client POST mutations and login verification.
 */
function doPost(e) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    const output = ContentService.createTextOutput();
    output.setMimeType(ContentService.MimeType.JSON);
    try {
        const payload = JSON.parse(e.postData.contents || "{}");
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
            const role = String((_a = payload.role) !== null && _a !== void 0 ? _a : "").trim();
            const email = String((_b = payload.email) !== null && _b !== void 0 ? _b : "").trim().toLowerCase();
            const password = String((_c = payload.password) !== null && _c !== void 0 ? _c : "");
            let authorized = false;
            let employeeId = null;
            for (let i = 1; i < values.length; i++) {
                const rowRole = String((_d = values[i][accessCol]) !== null && _d !== void 0 ? _d : "").trim();
                const rowEmail = String((_e = values[i][emailCol]) !== null && _e !== void 0 ? _e : "").trim().toLowerCase();
                const rowPass = String((_f = values[i][passCol]) !== null && _f !== void 0 ? _f : "");
                if (password.length > 0 && rowRole === role && rowEmail === email && rowPass === password) {
                    authorized = true;
                    const rawEmp = values[i][empIdCol];
                    employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
                    break;
                }
            }
            output.setContent(JSON.stringify({ ok: true, authorized, role, email: payload.email, employeeId }));
            return output;
        }
        if (payload.action === "appendRow" || payload.action === "updateRow" || payload.action === "replaceTable") {
            const table = String((_g = payload.table) !== null && _g !== void 0 ? _g : "");
            const guarded = ["Time_Entries", "TimeEntry_Dispute", "Overtime"];
            if (guarded.indexOf(table) !== -1) {
                const freezeCheck = isCutoffLocked(payload);
                if (freezeCheck.locked) {
                    output.setContent(JSON.stringify({ ok: false, error: "Cutoff Locked" }));
                    return output;
                }
            }
            const applied = applySheetMutation(payload);
            if (!applied.ok) {
                output.setContent(JSON.stringify({ ok: false, error: (_h = applied.error) !== null && _h !== void 0 ? _h : "Mutation failed" }));
                return output;
            }
            stampUpdatesTable(table, String((_j = payload.updatedBy) !== null && _j !== void 0 ? _j : "System"));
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
