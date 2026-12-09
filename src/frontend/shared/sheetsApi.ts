const APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbxE9_fxaI-tnj6PWQa1Rbfhq0zc2QOhMF9JnjONtHPcoIHxH4XOyXauXrEZwVdXqvWNtQ/exec";

/**
 * Fetches all rows from a named Google Sheet tab as typed JSON objects.
 */
export async function fetchSheetTable<T>(tableName: string): Promise<T[]> {
  const url = `${APPS_SCRIPT_URL}?action=getTable&table=${encodeURIComponent(tableName)}`;
  const res = await fetch(url);
  const json = await res.json();

  if (!json.ok) {
    throw new Error(json.error || `Failed to load ${tableName}`);
  }
  return json.rows as T[];
}

/**
 * Fetches all Google Sheet tabs in a single batch request from Apps Script.
 */
export async function fetchAllSheetTables(): Promise<Record<string, unknown[]>> {
  const url = `${APPS_SCRIPT_URL}?action=getAll`;
  const res = await fetch(url);
  const json = await res.json();

  if (!json.ok) {
    throw new Error(json.error || "Failed to load all tables");
  }
  return json.data as Record<string, unknown[]>;
}

/**
 * Fetches all Google Sheet tabs in a single batch request from Apps Script.
 */
export async function fetchAllSheetTables(): Promise<Record<string, unknown[]>> {
  const url = `${APPS_SCRIPT_URL}?action=getAll`;
  const res = await fetch(url);
  const json = await res.json();

  if (!json.ok) {
    throw new Error(json.error || "Failed to load all tables");
  }
  return json.data as Record<string, unknown[]>;
}

/**
 * Sends row mutations (append, update, or replace) to Google Apps Script using text/plain to bypass CORS preflight.
 */
export async function postSheetMutation(payload: {
  action: "appendRow" | "replaceTable" | "updateRow";
  table: string;
  row?: Record<string, unknown>;
  rows?: Record<string, unknown>[];
  keyColumn?: string;
  keyValue?: string | number;
  updatedBy?: string;
}): Promise<{ ok: boolean; timestamp: string }> {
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
