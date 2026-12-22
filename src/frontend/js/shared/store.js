import { fetchSheetTable, postSheetMutation } from "./sheetsApi.js";
import { normalizeTimestamp } from "./dateUtils.js";
import { logoutAndRedirect, getSession } from "./auth.js";
const DB_NAME = "ejdi_payroll_cache_db";
const STORE_NAME = "tables";
/**
 * Client-side cache and Google Sheets synchronization store backed by an
 * in-memory Map and IndexedDB for persistent, quota-safe storage.
 */
class PayrollStoreManager {
    constructor() {
        this.memoryCache = new Map();
        this.pendingTimestamps = null;
        this.pendingFetches = new Map();
    }
    openIndexedDB() {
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
    async readFromIndexedDB(tableName) {
        try {
            const db = await this.openIndexedDB();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, "readonly");
                const store = tx.objectStore(STORE_NAME);
                const req = store.get(tableName);
                req.onsuccess = () => {
                    const result = req.result;
                    resolve(result ?? null);
                };
                req.onerror = () => reject(req.error);
            });
        }
        catch {
            return null;
        }
    }
    async writeToIndexedDB(tableName, entry) {
        try {
            const db = await this.openIndexedDB();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, "readwrite");
                const store = tx.objectStore(STORE_NAME);
                const req = store.put({ table: tableName, ...entry });
                req.onsuccess = () => resolve();
                req.onerror = () => reject(req.error);
            });
        }
        catch {
            /* Ignore IndexedDB write failures in restricted contexts */
        }
    }
    async deleteFromIndexedDB(tableName) {
        try {
            const db = await this.openIndexedDB();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, "readwrite");
                const store = tx.objectStore(STORE_NAME);
                const req = store.delete(tableName);
                req.onsuccess = () => resolve();
                req.onerror = () => reject(req.error);
            });
        }
        catch {
            /* Ignore IndexedDB delete failures in restricted contexts */
        }
    }
    async fetchRemoteTimestamps() {
        if (this.pendingTimestamps) {
            return this.pendingTimestamps;
        }
        this.pendingTimestamps = (async () => {
            try {
                const rows = await fetchSheetTable("Updates");
                const timestamps = new Map();
                for (const row of rows) {
                    if (row.Table) {
                        timestamps.set(String(row.Table).trim(), String(row.TimeStamp ?? "").trim());
                    }
                }
                return timestamps;
            }
            finally {
                this.pendingTimestamps = null;
            }
        })();
        return this.pendingTimestamps;
    }
    saveToCache(tableName, rows, timestamp) {
        const entry = { timestamp, rows };
        this.memoryCache.set(tableName, entry);
        void this.writeToIndexedDB(tableName, entry);
    }
    async getTable(tableName, options = {}) {
        const { forceRefresh = false, onRevalidated } = options;
        if (!forceRefresh) {
            const cached = this.memoryCache.get(tableName) ?? (await this.readFromIndexedDB(tableName));
            if (cached) {
                this.memoryCache.set(tableName, cached);
                void this.revalidateInBackground(tableName, cached.timestamp, onRevalidated);
                return cached.rows;
            }
        }
        const existingPromise = this.pendingFetches.get(tableName);
        if (existingPromise) {
            return existingPromise;
        }
        const request = (async () => {
            try {
                const rows = await fetchSheetTable(tableName);
                const timestamps = await this.fetchRemoteTimestamps();
                const remoteTs = timestamps.get(tableName) ?? normalizeTimestamp(new Date());
                this.saveToCache(tableName, rows, remoteTs);
                return rows;
            }
            finally {
                this.pendingFetches.delete(tableName);
            }
        })();
        this.pendingFetches.set(tableName, request);
        return request;
    }
    async revalidateInBackground(tableName, cachedTimestamp, onRevalidated) {
        try {
            const timestamps = await this.fetchRemoteTimestamps();
            const remoteTs = timestamps.get(tableName);
            if (remoteTs && remoteTs !== cachedTimestamp) {
                const freshRows = await fetchSheetTable(tableName);
                this.saveToCache(tableName, freshRows, remoteTs);
                onRevalidated?.(freshRows);
            }
        }
        catch {
            /* Ignore background revalidation failures; cached data remains valid */
        }
    }
    /**
     * Mutates a Google Sheet tab via Apps Script with the active session token
     * and invalidates the local cache for that table.
     */
    async mutateTable(payload) {
        const token = (getSession()?.token ?? sessionStorage.getItem("ejdi_token")) || "";
        try {
            const result = await postSheetMutation({ ...payload, token });
            this.invalidateTable(payload.table);
            return result;
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes("UNAUTHORIZED:")) {
                void logoutAndRedirect();
            }
            throw err;
        }
    }
    invalidateTable(tableName) {
        this.memoryCache.delete(tableName);
        void this.deleteFromIndexedDB(tableName);
    }
}
export const PayrollStore = new PayrollStoreManager();
