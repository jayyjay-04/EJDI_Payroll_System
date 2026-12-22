const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwZTCFk5YqaSoou0OZpcGhYXByzZWBM-UpLswkOqSV8r9l2nkphza0sgMtCjnkERDZ09Q/exec";
/**
 * Detects whether the page is running inside a Google Apps Script HtmlService iframe.
 */
function isGasMode() {
    try {
        const win = window;
        return !!(win.__GAS_APP_URL__ || win.google?.script?.run);
    }
    catch {
        return false;
    }
}
/**
 * Returns the google.script.run runner object when in GAS mode, else null.
 */
function getGasRunner() {
    if (!isGasMode())
        return null;
    try {
        const run = window.google?.script?.run;
        return run ?? null;
    }
    catch {
        return null;
    }
}
/**
 * Invokes a google.script.run server function, chaining withSuccessHandler and
 * withFailureHandler on google.script.run BEFORE invoking the server function
 * (the server function must be the final step of the chain).
 */
export function gasCall(fnName, ...args) {
    return new Promise((resolve, reject) => {
        const run = getGasRunner();
        if (!run || typeof run[fnName] !== "function") {
            reject(new Error(`google.script.run.${fnName} is not available`));
            return;
        }
        // Chain handlers on google.script.run first, then invoke the server function last.
        const chain = run
            .withSuccessHandler((result) => resolve(result))
            .withFailureHandler((err) => reject(err ?? new Error(`google.script.run.${fnName} failed`)));
        chain[fnName](...args);
    });
}
/**
 * Returns the active GAS session token from the injected object or URL.
 */
function getGasToken() {
    const win = window;
    return (win.__GAS_SESSION_TOKEN__ ||
        win.__GAS_SESSION__?.token ||
        new URLSearchParams(window.location.search).get("token") ||
        "");
}
/**
 * Fetches the Access sheet with the Password column stripped, via the session-guarded
 * serverGetAccessSafe function. Returns null when unauthorized or when not running in
 * GAS (caller should skip silently). Never exposes passwords.
 */
export async function fetchAccessTableSafe() {
    const token = getGasToken();
    if (!isGasMode() || !token)
        return null;
    try {
        const result = await gasCall("serverGetAccessSafe", token);
        if (!result.ok)
            return null; // unauthorized / error → caller skips silently
        return result.rows ?? [];
    }
    catch {
        return null; // skip silently on any failure
    }
}
/**
 * Fetches all rows from a named Google Sheet tab as typed JSON objects.
 * Uses google.script.run inside GAS iframes; falls back to fetch() elsewhere.
 */
export async function fetchSheetTable(tableName) {
    const token = window.__GAS_SESSION_TOKEN__ ||
        new URLSearchParams(window.location.search).get("token") ||
        "";
    if (isGasMode()) {
        try {
            const result = await gasCall("serverGetTable", token, tableName);
            if (!result.ok) {
                throw new Error(result.error || `Failed to load ${tableName}`);
            }
            return (result.rows ?? []);
        }
        catch (err) {
            throw new Error(`Failed to load ${tableName}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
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
 * Uses google.script.run inside GAS iframes; falls back to fetch() elsewhere.
 */
export async function fetchAllSheetTables() {
    const token = window.__GAS_SESSION_TOKEN__ ||
        new URLSearchParams(window.location.search).get("token") ||
        "";
    if (isGasMode()) {
        try {
            const result = await gasCall("serverGetAll", token);
            if (!result.ok) {
                throw new Error(result.error || "Failed to load all tables");
            }
            return result.data ?? {};
        }
        catch (err) {
            throw new Error(`Failed to load all tables: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const url = `${APPS_SCRIPT_URL}?action=getAll`;
    const res = await fetch(url);
    const json = await res.json();
    if (!json.ok) {
        throw new Error(json.error || "Failed to load all tables");
    }
    return json.data;
}
/**
 * Sends row mutations (append, update, or replace) to Google Apps Script.
 * Uses google.script.run inside GAS iframes; falls back to fetch() elsewhere.
 * Throws a descriptive error (visible to the UI) on failure instead of failing silently.
 */
export async function postSheetMutation(payload) {
    const token = payload.token ||
        window.__GAS_SESSION_TOKEN__ ||
        new URLSearchParams(window.location.search).get("token") ||
        "";
    if (isGasMode()) {
        const fnMap = {
            appendRow: "serverAppendRow",
            replaceTable: "serverReplaceTable",
            updateRow: "serverUpdateRow",
        };
        const fnName = fnMap[payload.action];
        try {
            const result = await gasCall(fnName, token, payload);
            if (!result.ok) {
                throw new Error(result.error || `Failed to update ${payload.table}`);
            }
            return { ok: true, timestamp: result.timestamp ?? "" };
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`Failed to update ${payload.table}: ${msg}`);
        }
    }
    const res = await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ ...payload, token }),
    });
    const json = await res.json();
    if (!json.ok) {
        throw new Error(json.error || `Failed to update ${payload.table}`);
    }
    return json;
}
