import { PayrollStore } from "../../shared/store.js";

export interface BiometricPunch {
  ID: string;
  "Employee ID": number;
  "Time Entry": string;
}

/**
 * Isolated placeholder hook invoked by the backend supervisor to fetch raw punches
 * from the biometrics machine since the given timestamp.
 */
export async function fetchFromBiometricsMachine(lastSyncTimestamp?: string): Promise<BiometricPunch[]> {
  void lastSyncTimestamp;
  return [];
}

/**
 * Deduplicates incoming punches against Time_Entries.ID and updates PayrollStore.
 */
export async function runBiometricsSync(): Promise<void> {
  const existing = await PayrollStore.getTable<BiometricPunch>("Time_Entries");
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
    rows: merged as unknown as Record<string, unknown>[],
    updatedBy: "Biometrics_Sync",
  });
}
