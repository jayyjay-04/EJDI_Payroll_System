import { PayrollStore } from "../../shared/store.js";
/**
 * Isolated placeholder hook invoked by the backend supervisor to fetch raw punches
 * from the biometrics machine since the given timestamp.
 */
export async function fetchFromBiometricsMachine(lastSyncTimestamp) {
    void lastSyncTimestamp;
    return [];
}
/**
 * Deduplicates incoming punches against Time_Entries.ID and updates PayrollStore.
 */
export async function runBiometricsSync() {
    const existing = await PayrollStore.getTable("Time_Entries");
    const existingIds = new Set(existing.map((row) => String(row.ID)));
    const lastSync = existing.length ? existing[existing.length - 1]["Time Entry"] : undefined;
    const incoming = await fetchFromBiometricsMachine(lastSync);
    const newPunches = incoming.filter((punch) => !existingIds.has(String(punch.ID)));
    if (newPunches.length === 0) {
        return;
    }
    const merged = [...existing, ...newPunches];
    await PayrollStore.mutateTable({
        action: "replaceTable",
        table: "Time_Entries",
        rows: merged,
        updatedBy: "Biometrics_Sync",
    });
}
