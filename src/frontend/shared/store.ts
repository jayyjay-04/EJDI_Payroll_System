import { fetchSheetTable, postSheetMutation } from "./sheetsApi.js";
import { normalizeTimestamp } from "./dateUtils.js";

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
 * in-memory Map and IndexedDB for persistent, quota-safe storage of all
 * 15 sheets including the 18,817-row Time_Entries table.
 */
class PayrollStoreManager {
  private memoryCache = new Map<string, CacheEntry>();
  private pendingTimestamps: Promise<Map<string, string>> | null = null;
  private pendingFetches = new Map<string, Promise<unknown[]>>();

  /**
   * Opens (or creates) the IndexedDB database and ensures the tables object store exists.
   */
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

  /**
   * Reads a cached table entry from IndexedDB by table name.
   */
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

  /**
   * Writes a cached table entry to IndexedDB by table name.
   */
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

  /**
   * Deletes a cached table entry from IndexedDB by table name.
   */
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

  /**
   * Fetches the Updates sheet once to obtain the latest remote timestamp per table,
   * deduplicating concurrent callers behind a single in-flight Promise.
   */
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

  /**
   * Persists a table payload and its Updates timestamp to RAM and IndexedDB.
   */
  private saveToCache(tableName: string, rows: unknown[], timestamp: string): void {
    const entry: CacheEntry = { timestamp, rows };
    this.memoryCache.set(tableName, entry);
    void this.writeToIndexedDB(tableName, entry);
  }

  /**
   * Returns rows for the requested sheet tab using a stale-while-revalidate strategy.
   * Cached rows (RAM or IndexedDB) render immediately; remote timestamp verification
   * happens in the background and triggers onRevalidated only when the timestamp changed.
   */
  public async getTable<T>(
    tableName: string,
    options: { forceRefresh?: boolean; onRevalidated?: (freshRows: T[]) => void } = {}
  ): Promise<T[]> {
    const { forceRefresh = false, onRevalidated } = options;

    if (!forceRefresh) {
      const cached = this.memoryCache.get(tableName) ?? (await this.readFromIndexedDB(tableName));
      if (cached) {
        this.memoryCache.set(tableName, cached);
        void this.revalidateInBackground(tableName, cached.timestamp, onRevalidated as (freshRows: unknown[]) => void);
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

  /**
   * Background revalidation: compares the remote timestamp against the cached timestamp
   * and fetches fresh rows only when they differ, then invokes onRevalidated.
   */
  private async revalidateInBackground(
    tableName: string,
    cachedTimestamp: string,
    onRevalidated: (freshRows: unknown[]) => void
  ): Promise<void> {
    try {
      const timestamps = await this.fetchRemoteTimestamps();
      const remoteTs = timestamps.get(tableName);
      if (remoteTs && remoteTs !== cachedTimestamp) {
        const freshRows = await fetchSheetTable<unknown[]>(tableName);
        this.saveToCache(tableName, freshRows, remoteTs);
        onRevalidated(freshRows);
      }
    } catch {
      /* Ignore background revalidation failures; cached data remains valid */
    }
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
    return result;
  }

  /**
   * Clears cached data for a specific table from RAM and IndexedDB.
   */
  public invalidateTable(tableName: string): void {
    this.memoryCache.delete(tableName);
    void this.deleteFromIndexedDB(tableName);
  }
}

export const PayrollStore = new PayrollStoreManager();
