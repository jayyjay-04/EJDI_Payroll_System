const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwZTCFk5YqaSoou0OZpcGhYXByzZWBM-UpLswkOqSV8r9l2nkphza0sgMtCjnkERDZ09Q/exec";
/**
 * Fetches all rows from a named Google Sheet tab as typed JSON objects.
 */
export async function fetchSheetTable(tableName) {
    const url = `${APPS_SCRIPT_URL}?action=getTable&table=${encodeURIComponent(tableName)}`;
    const res = await fetch(url);
    const json = await res.json();
    if (!json.ok) {
        throw new Error(json.error || `Failed to load ${tableName}`);
    }
    return json.rows;
}
/**
 * Fetches all Google Sheet tabs in a single batch request from Apps Script.
 */
export async function fetchAllSheetTables() {
    const url = `${APPS_SCRIPT_URL}?action=getAll`;
    const res = await fetch(url);
    const json = await res.json();
    if (!json.ok) {
        throw new Error(json.error || "Failed to load all tables");
    }
    return json.data;
}
/**
 * Sends row mutations (append, update, or replace) to Google Apps Script using text/plain to bypass CORS preflight.
 */
export async function postSheetMutation(payload) {
    const res = await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!json.ok) {
        throw new Error(json.error || `Failed to update ${payload.table}`);
    }
    return json;
}
