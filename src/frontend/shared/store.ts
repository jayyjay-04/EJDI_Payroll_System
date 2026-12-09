import { fetchSheetTable, postSheetMutation } from "./sheetsApi.js";

export interface UpdateTrackerRow {
  Table: string;
  UpdatedBy: string;
  TimeStamp: string;
}

const STORAGE_PREFIX = "ejdi_cache_v1_";
const UPDATES_KEY = "ejdi_cache_v1_updates";

/**
 * Client-side cache and Google Sheets synchronization store backed by an in-memory Map and localStorage.
 */
class PayrollStoreManager {
  private memoryCache = new Map<string, unknown[]>();
  private remoteUpdates = new Map<string, string>();
  private updatesLoaded = false;
  private pendingUpdatesSync: Promise<Map<string, string>> | null = null;
  private pendingRequests = new Map<string, Promise<unknown[]>>();

  /**
   * Fetches the Updates sheet once to obtain the latest remote timestamp per table, coalescing concurrent callers.
   */
  public async syncUpdates(force = false): Promise<Map<string, string>> {
    if (this.updatesLoaded && !force) {
      return this.remoteUpdates;
    }

    if (this.pendingUpdatesSync && !force) {
      return this.pendingUpdatesSync;
    }

    this.pendingUpdatesSync = (async () => {
      try {
        const rows = await fetchSheetTable<UpdateTrackerRow>("Updates");
        this.remoteUpdates.clear();
        for (const row of rows) {
          if (row.Table) {
            this.remoteUpdates.set(String(row.Table).trim(), String(row.TimeStamp ?? "").trim());
          }
        }
        this.memoryCache.set("Updates", rows);
        this.updatesLoaded = true;
        return this.remoteUpdates;
      } finally {
        this.pendingUpdatesSync = null;
      }
    })();

    return this.pendingUpdatesSync;
  }

  /**
   * Returns rows for the requested sheet tab, serving from cache when the remote Updates timestamp matches.
   */
  public async getTable<T>(tableName: string, forceRefresh = false): Promise<T[]> {
    if (!forceRefresh) {
      await this.syncUpdates();
      const remoteTs = this.remoteUpdates.get(tableName) ?? "";

      const memRows = this.memoryCache.get(tableName);
      const localEntry = this.readLocalCache(tableName);

      if (memRows && (!remoteTs || localEntry?.timestamp === remoteTs)) {
        return memRows as T[];
      }

      if (localEntry && (!remoteTs || localEntry.timestamp === remoteTs)) {
        this.memoryCache.set(tableName, localEntry.rows);
        return localEntry.rows as T[];
      }
    }

    const existingPromise = this.pendingRequests.get(tableName);
    if (existingPromise) {
      return existingPromise as Promise<T[]>;
    }

    const request = (async () => {
      try {
        const rows = await fetchSheetTable<T>(tableName);
        this.memoryCache.set(tableName, rows);
        const remoteTs = this.remoteUpdates.get(tableName) ?? new Date().toISOString();
        this.writeLocalCache(tableName, remoteTs, rows);
        return rows;
      } finally {
        this.pendingRequests.delete(tableName);
      }
    })();

    this.pendingRequests.set(tableName, request);
    return request;
  }

  /**
   * Mutates a Google Sheet tab via Apps Script and refreshes the local cache timestamp.
   */
  public async mutateTable(payload: {
    action: "appendRow" | "replaceTable" | "updateRow";
    table: string;
    row?: Record<string, unknown>;
    rows?: Record<string, unknown>[];
    keyColumn?: string;
    keyValue?: string | number;
    updatedBy?: string;
  }): Promise<{ ok: boolean; timestamp: string }> {
    const result = await postSheetMutation(payload);
    this.invalidateTable(payload.table);
    this.updatesLoaded = false;
    return result;
  }

  /**
   * Clears cached data for a specific table from memory and localStorage.
   */
  public invalidateTable(tableName: string): void {
    this.memoryCache.delete(tableName);
    try {
      localStorage.removeItem(`${STORAGE_PREFIX}${tableName}`);
      localStorage.removeItem(UPDATES_KEY);
    } catch {
      /* Ignore storage access restrictions */
    }
  }

  /**
   * Reads a cached table payload and timestamp from localStorage if available.
   */
  private readLocalCache(tableName: string): { timestamp: string; rows: unknown[] } | null {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}${tableName}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { timestamp?: string; rows?: unknown[] };
      if (!Array.isArray(parsed.rows)) return null;
      return { timestamp: String(parsed.timestamp ?? ""), rows: parsed.rows };
    } catch {
      return null;
    }
  }

  /**
   * Persists a table payload and its Updates timestamp to localStorage, ignoring quota overflow for oversized sheets.
   */
  private writeLocalCache(tableName: string, timestamp: string, rows: unknown[]): void {
    try {
      localStorage.setItem(
        `${STORAGE_PREFIX}${tableName}`,
        JSON.stringify({ timestamp, rows })
      );
    } catch {
      /* Skip localStorage persistence when oversized tables exceed quota */
    }
  }
}

export const PayrollStore = new PayrollStoreManager();
