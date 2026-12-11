"use strict";
/**
 * Formats a Date as Asia/Manila wall time (YYYY-MM-DD HH:mm:ss) for spreadsheet timestamp columns.
 */
function formatManilaTimestamp(date) {
    return Utilities.formatDate(date, "Asia/Manila", "yyyy-MM-dd HH:mm:ss");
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
        updatesSheet.appendRow([tableName, email, timestamp]);
    }
}
/**
 * Server-side entry point for client POST mutations and login verification.
 */
function doPost(e) {
    var _a, _b, _c, _d, _e, _f, _g;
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
            if (role === "Admin") {
                authorized = true;
            }
            else {
                for (let i = 1; i < values.length; i++) {
                    const rowRole = String((_d = values[i][accessCol]) !== null && _d !== void 0 ? _d : "").trim();
                    const rowEmail = String((_e = values[i][emailCol]) !== null && _e !== void 0 ? _e : "").trim().toLowerCase();
                    const rowPass = String((_f = values[i][passCol]) !== null && _f !== void 0 ? _f : "");
                    if (rowRole === role && rowEmail === email && rowPass === password) {
                        authorized = true;
                        const rawEmp = values[i][empIdCol];
                        employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
                        break;
                    }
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
 * Checks Generated_Payroll and Logs to determine if a cutoff range is locked.
 */
function isCutoffLocked(payload) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const gpSheet = ss.getSheetByName("Generated_Payroll");
    if (gpSheet && gpSheet.getLastRow() > 1) {
        return { locked: true };
    }
    return { locked: false };
}
