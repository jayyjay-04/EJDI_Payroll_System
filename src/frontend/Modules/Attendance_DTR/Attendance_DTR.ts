import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import {
  normalizeDate,
  normalizeTime24,
  formatEmployeeName,
} from "../../shared/dateUtils.js";
import { runBiometricsSync } from "./biometricsSync.js";

/**
 * Shape of a single raw biometric punch row from the Time_Entries sheet.
 */
interface RawTimeEntryRow {
  ID: string;
  "Employee ID": number;
  name: string;
  "Time Entry": string;
}

/**
 * Shape of an employee row used to resolve display names.
 */
interface EmployeeRow {
  "Employee ID": number;
  Name: string;
}

/**
 * Shape of a pivoted daily DTR row with 6 punch slots.
 */
interface PivotedDtrRow {
  employeeId: number;
  name: string;
  date: string;
  slots: [
    string | null,
    string | null,
    string | null,
    string | null,
    string | null,
    string | null
  ];
  state: "Complete" | "Incomplete";
}

const SLOT_COUNT = 6;
const ANTI_SPAM_MINUTES = 10;

/**
 * Converts an HH:mm:ss time string into total minutes since midnight.
 */
function timeToMinutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

/**
 * Removes consecutive punches that occur within the anti-spam window of the
 * previously kept punch, returning chronologically ordered valid punches.
 */
function applyAntiSpamFilter(punches: string[]): string[] {
  const filtered: string[] = [];
  let lastMinutes: number | null = null;

  for (const punch of punches) {
    const normalized = normalizeTime24(punch);
    const minutes = timeToMinutes(normalized);
    if (lastMinutes !== null && minutes - lastMinutes < ANTI_SPAM_MINUTES) {
      continue;
    }
    filtered.push(normalized);
    lastMinutes = minutes;
  }

  return filtered;
}

/**
 * Groups raw punches by employee and date, applies the anti-spam filter, and
 * maps valid punches into the 6 daily DTR slots.
 */
function pivotTimeEntries(
  entries: RawTimeEntryRow[],
  employees: EmployeeRow[]
): PivotedDtrRow[] {
  const nameById = new Map<number, string>();
  for (const emp of employees) {
    nameById.set(emp["Employee ID"], formatEmployeeName(emp.Name));
  }

  const grouped = new Map<string, RawTimeEntryRow[]>();
  for (const entry of entries) {
    const date = normalizeDate(entry["Time Entry"]);
    const key = `${entry["Employee ID"]}|${date}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(entry);
    grouped.set(key, bucket);
  }

  const rows: PivotedDtrRow[] = [];
  for (const [key, group] of grouped) {
    const [employeeIdStr, date] = key.split("|");
    const employeeId = Number(employeeIdStr);
    const name = nameById.get(employeeId) ?? String(employeeId);

    const times = group.map((entry) => entry["Time Entry"]).sort();
    const filtered = applyAntiSpamFilter(times);

    const slots: [
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
      string | null
    ] = [null, null, null, null, null, null];
    for (let i = 0; i < Math.min(filtered.length, SLOT_COUNT); i++) {
      slots[i] = filtered[i];
    }

    const isIncomplete = filtered.length % 2 !== 0 || filtered.some((s) => s === null);
    const state: "Complete" | "Incomplete" = isIncomplete ? "Incomplete" : "Complete";

    rows.push({ employeeId, name, date, slots, state });
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId);
  return rows;
}

/**
 * Renders the pivoted DTR table body with optional search filtering.
 */
function renderPivoted(rows: PivotedDtrRow[]): void {
  const tbody = document.getElementById("pivotedDtrBody");
  const searchInput = document.getElementById("dtrSearch") as HTMLInputElement | null;
  if (!tbody) return;

  const query = (searchInput?.value || "").trim().toLowerCase();
  const filtered = rows.filter(
    (r) =>
      !query ||
      String(r.employeeId).includes(query) ||
      r.name.toLowerCase().includes(query)
  );

  tbody.innerHTML = filtered
    .map(
      (r) => `
        <tr>
          <td class="mono">${r.employeeId}</td>
          <td><strong>${r.name}</strong></td>
          <td class="mono">${r.date}</td>
          ${r.slots.map((s) => `<td class="mono">${s || "—"}</td>`).join("")}
          <td><span class="pill ${r.state === "Complete" ? "pill-dark" : "pill-outline"}">${r.state}</span></td>
        </tr>`
    )
    .join("");
}

/**
 * Renders the raw Time_Entries table body.
 */
function renderRaw(entries: RawTimeEntryRow[]): void {
  const tbody = document.getElementById("rawEntriesBody");
  if (!tbody) return;

  tbody.innerHTML = entries
    .map(
      (r) => `
        <tr>
          <td class="mono">${r.ID}</td>
          <td class="mono">${r["Employee ID"]}</td>
          <td>${r.name}</td>
          <td class="mono">${r["Time Entry"]}</td>
        </tr>`
    )
    .join("");
}

/**
 * Populates the KPI strip with live counts from the loaded data.
 */
function populateKpis(entries: RawTimeEntryRow[], rows: PivotedDtrRow[]): void {
  const totalEl = document.getElementById("totalEntriesValue");
  const slotsEl = document.getElementById("slotsPerDayValue");
  const incompleteEl = document.getElementById("incompleteDaysValue");

  if (totalEl) totalEl.textContent = entries.length.toLocaleString();
  if (slotsEl) slotsEl.textContent = `${SLOT_COUNT} Slots`;
  if (incompleteEl) {
    const incompleteCount = rows.filter((r) => r.state === "Incomplete").length;
    incompleteEl.textContent = String(incompleteCount);
  }
}

/**
 * Sets up tab switching between Pivoted and Raw views.
 */
function setupTabs(): void {
  const tabButtons = document.querySelectorAll<HTMLButtonElement>(".tab-btn[data-tab]");
  const panels = document.querySelectorAll<HTMLElement>("[data-tab-panel]");
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      tabButtons.forEach((b) => {
        const isMatch = b.dataset.tab === target;
        b.classList.toggle("active", isMatch);
        b.setAttribute("aria-selected", String(isMatch));
      });
      panels.forEach((p) => {
        p.hidden = p.dataset.tabPanel !== target;
      });
    });
  });
}

/**
 * Wires the Sync from Device button to the biometrics sync hook, then reloads data.
 */
function setupBiometricsSync(
  noticeEl: HTMLElement | null,
  reload: () => Promise<void>
): void {
  const syncBtn = document.querySelector<HTMLButtonElement>(
    '[data-action="sync-biometrics"]'
  );
  if (!syncBtn) return;

  syncBtn.addEventListener("click", async () => {
    if (noticeEl) noticeEl.textContent = "Syncing punches from biometrics device...";
    try {
      await runBiometricsSync();
      if (noticeEl) noticeEl.textContent = "Biometrics sync complete. Reloading...";
      await reload();
    } catch (err) {
      if (noticeEl) {
        noticeEl.textContent = err instanceof Error ? err.message : "Biometrics sync failed.";
      }
    }
  });
}

/**
 * Wires the CSV/Excel upload handler to select a file for punch ingestion.
 */
function setupCsvUpload(): void {
  const uploadBtn = document.querySelector<HTMLButtonElement>(
    '[data-action="upload-csv"]'
  );
  if (!uploadBtn) return;

  uploadBtn.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,.xlsx,.xls";
    input.addEventListener("change", async (event: Event) => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
    });
    input.click();
  });
}

/**
 * Wires the Clean & Pivot Logs button to re-run pivot and re-render.
 */
function setupCleanPivot(reload: () => Promise<void>): void {
  const pivotBtn = document.querySelector<HTMLButtonElement>(
    '[data-action="clean-pivot"]'
  );
  if (!pivotBtn) return;

  pivotBtn.addEventListener("click", async () => {
    await reload();
  });
}

/**
 * Initializes the Stage 2 Attendance & DTR module and binds live Google Sheets tables.
 */
async function initAttendanceDtr(): Promise<void> {
  const notice = document.getElementById("attendanceNotice");
  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };

  setNotice("Loading Time_Entries and Employees from Google Sheets...");

  let entries: RawTimeEntryRow[] = [];
  let employees: EmployeeRow[] = [];
  let rows: PivotedDtrRow[] = [];

  const reload = async (forceRefresh = false): Promise<void> => {
    setNotice(
      forceRefresh
        ? "Force refreshing Time_Entries and Employees from Google Sheets..."
        : "Loading Time_Entries and Employees from Google Sheets..."
    );
    try {
      const [entryData, empData] = await Promise.all([
        PayrollStore.getTable<RawTimeEntryRow>("Time_Entries", {
          forceRefresh,
          onRevalidated: (freshRows) => {
            entries = freshRows as RawTimeEntryRow[];
            rows = pivotTimeEntries(entries, employees);
            populateKpis(entries, rows);
            renderPivoted(rows);
            renderRaw(entries);
            setNotice(
              `Revalidated Time_Entries: ${entries.length} time entries, ${employees.length} employees.`
            );
          },
        }),
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh,
          onRevalidated: (freshRows) => {
            employees = freshRows as EmployeeRow[];
            rows = pivotTimeEntries(entries, employees);
            populateKpis(entries, rows);
            renderPivoted(rows);
            renderRaw(entries);
            setNotice(
              `Revalidated Employees: ${entries.length} time entries, ${employees.length} employees.`
            );
          },
        }),
      ]);
      entries = entryData;
      employees = empData;
      rows = pivotTimeEntries(entries, employees);
      populateKpis(entries, rows);
      renderPivoted(rows);
      renderRaw(entries);
      setNotice(
        `Loaded ${entries.length} time entries and ${employees.length} employees. ${rows.filter((r) => r.state === "Incomplete").length} incomplete days.`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to load Time_Entries or Employees.");
    }
  };

  await reload();

  setupTabs();
  setupBiometricsSync(notice, () => reload(true));
  setupCsvUpload();
  setupCleanPivot(() => reload(true));

  const searchInput = document.getElementById("dtrSearch") as HTMLInputElement | null;
  searchInput?.addEventListener("input", () => renderPivoted(rows));
}

void initAttendanceDtr();

import { initTheme } from "../../shared/theme.js";
initTheme();
