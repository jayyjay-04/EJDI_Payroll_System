"use strict";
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
    const timestamp = new Date().toISOString();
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
