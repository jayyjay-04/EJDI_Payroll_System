import { fetchSheetTable, postSheetMutation } from "./sheetsApi.js";
import { normalizeTimestamp } from "./dateUtils.js";
import { logoutAndRedirect, getSession } from "./auth.js";

export interface UpdateTrackerRow {
  Table: string;
  UpdatedBy: string;
  TimeStamp: string;
}

interface CacheEntry {
  timestamp: string;
  rows: unknown[];
}

const DB_NAME = "ejdi_payroll_cache_db";
const STORE_NAME = "tables";

/**
 * Client-side cache and Google Sheets synchronization store backed by an
 * in-memory Map and IndexedDB for persistent, quota-safe storage.
 */
class PayrollStoreManager {
  private memoryCache = new Map<string, CacheEntry>();
  private pendingTimestamps: Promise<Map<string, string>> | null = null;
  private pendingFetches = new Map<string, Promise<unknown[]>>();

  private openIndexedDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "table" });
        }
      };
    });
  }

  private async readFromIndexedDB(tableName: string): Promise<CacheEntry | null> {
    try {
      const db = await this.openIndexedDB();
      return new Promise<CacheEntry | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(tableName);
        req.onsuccess = () => {
          const result = req.result as CacheEntry | undefined;
          resolve(result ?? null);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  private async writeToIndexedDB(tableName: string, entry: CacheEntry): Promise<void> {
    try {
      const db = await this.openIndexedDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.put({ table: tableName, ...entry });
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      /* Ignore IndexedDB write failures in restricted contexts */
    }
  }

  private async deleteFromIndexedDB(tableName: string): Promise<void> {
    try {
      const db = await this.openIndexedDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(tableName);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      /* Ignore IndexedDB delete failures in restricted contexts */
    }
  }

  private async fetchRemoteTimestamps(): Promise<Map<string, string>> {
    if (this.pendingTimestamps) {
      return this.pendingTimestamps;
    }

    this.pendingTimestamps = (async () => {
      try {
        const rows = await fetchSheetTable<UpdateTrackerRow>("Updates");
        const timestamps = new Map<string, string>();
        for (const row of rows) {
          if (row.Table) {
            timestamps.set(String(row.Table).trim(), String(row.TimeStamp ?? "").trim());
          }
        }
        return timestamps;
      } finally {
        this.pendingTimestamps = null;
      }
    })();

    return this.pendingTimestamps;
  }

  private saveToCache(tableName: string, rows: unknown[], timestamp: string): void {
    const entry: CacheEntry = { timestamp, rows };
    this.memoryCache.set(tableName, entry);
    void this.writeToIndexedDB(tableName, entry);
  }

  public async getTable<T>(
    tableName: string,
    options: { forceRefresh?: boolean; onRevalidated?: (freshRows: T[]) => void } = {}
  ): Promise<T[]> {
    const { forceRefresh = false, onRevalidated } = options;

    if (!forceRefresh) {
      const cached = this.memoryCache.get(tableName) ?? (await this.readFromIndexedDB(tableName));
      if (cached) {
        this.memoryCache.set(tableName, cached);
        void this.revalidateInBackground(
          tableName,
          cached.timestamp,
          onRevalidated as (freshRows: unknown[]) => void
        );
        return cached.rows as T[];
      }
    }

    const existingPromise = this.pendingFetches.get(tableName);
    if (existingPromise) {
      return existingPromise as Promise<T[]>;
    }

    const request = (async () => {
      try {
        const rows = await fetchSheetTable<T>(tableName);
        const timestamps = await this.fetchRemoteTimestamps();
        const remoteTs = timestamps.get(tableName) ?? normalizeTimestamp(new Date());
        this.saveToCache(tableName, rows, remoteTs);
        return rows;
      } finally {
        this.pendingFetches.delete(tableName);
      }
    })();

    this.pendingFetches.set(tableName, request);
    return request;
  }

  private async revalidateInBackground(
    tableName: string,
    cachedTimestamp: string,
    onRevalidated?: (freshRows: unknown[]) => void
  ): Promise<void> {
    try {
      const timestamps = await this.fetchRemoteTimestamps();
      const remoteTs = timestamps.get(tableName);
      if (remoteTs && remoteTs !== cachedTimestamp) {
        const freshRows = await fetchSheetTable<unknown[]>(tableName);
        this.saveToCache(tableName, freshRows, remoteTs);
        onRevalidated?.(freshRows);
      }
    } catch {
      /* Ignore background revalidation failures; cached data remains valid */
    }
  }

  /**
   * Mutates a Google Sheet tab via Apps Script with the active session token
   * and invalidates the local cache for that table.
   */
  public async mutateTable(payload: {
    action: "appendRow" | "replaceTable" | "updateRow";
    table: string;
    row?: Record<string, unknown>;
    rows?: Record<string, unknown>[];
    keyColumn?: string;
    keyValue?: string | number;
    updatedBy?: string;
    includeSSS?: boolean;
    includePhilHealth?: boolean;
    includePagIBIG?: boolean;
  }): Promise<{ ok: boolean; timestamp: string }> {
    const token = (getSession()?.token ?? sessionStorage.getItem("ejdi_token")) || "";
    try {
      const result = await postSheetMutation({ ...payload, token });
      this.invalidateTable(payload.table);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("UNAUTHORIZED:")) {
        void logoutAndRedirect();
      }
      throw err;
    }
  }

  public invalidateTable(tableName: string): void {
    this.memoryCache.delete(tableName);
    void this.deleteFromIndexedDB(tableName);
  }
}

export const PayrollStore = new PayrollStoreManager();