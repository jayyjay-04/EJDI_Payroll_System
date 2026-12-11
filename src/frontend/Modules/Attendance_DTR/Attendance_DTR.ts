import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders, SortDirection } from "../../shared/tableSort.js";
import {
  normalizeDate,
  normalizeTime24,
  formatEmployeeName,
} from "../../shared/dateUtils.js";
import { initTheme } from "../../shared/theme.js";
import { runBiometricsSync } from "./biometricsSync.js";

interface RawTimeEntryRow {
  ID: string;
  "Employee ID": number;
  name: string;
  "Time Entry": string;
}

interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Status?: string;
}

interface PivotedDtrRow {
  employeeId: number;
  name: string;
  date: string;
  t1: string;
  t2: string;
  t3: string;
  t4: string;
  t5: string;
  t6: string;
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

interface DemoStateOverlay {
  employees?: EmployeeRow[];
  timeEntries?: RawTimeEntryRow[];
  lastSyncSource?: string;
}

const SLOT_COUNT = 6;
const ANTI_SPAM_MINUTES = 10;
const DEMO_STATE_KEY = "ejdi_demo_state";
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";

/**
 * Escapes HTML special characters before rendering values into table markup.
 */
function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Reads the active preview role from sessionStorage, defaulting to FINANCE.
 */
function getActiveRole(): "FINANCE" | "HR" {
  try {
    const raw = (sessionStorage.getItem(ROLE_STORAGE_KEY) || "FINANCE").toUpperCase();
    return raw === "HR" ? "HR" : "FINANCE";
  } catch {
    return "FINANCE";
  }
}

/**
 * Reads the persisted client-side demo state overlay from localStorage.
 */
function readDemoOverlay(): DemoStateOverlay {
  try {
    const raw = localStorage.getItem(DEMO_STATE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as DemoStateOverlay;
  } catch {
    return {};
  }
}

/**
 * Merges and persists partial state updates into localStorage under ejdi_demo_state.
 */
function writeDemoOverlay(patch: DemoStateOverlay): void {
  try {
    const existing = readDemoOverlay();
    localStorage.setItem(DEMO_STATE_KEY, JSON.stringify({ ...existing, ...patch }));
  } catch {
    return;
  }
}

/**
 * Computes the semi-monthly cutoff key (YYYY-MM-01 or YYYY-MM-16) for a YYYY-MM-DD date.
 */
function getCutoffKey(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return "";
  const day = Number(dateStr.slice(8, 10));
  if (!Number.isFinite(day)) return "";
  return day <= 15 ? `${dateStr.slice(0, 7)}-01` : `${dateStr.slice(0, 7)}-16`;
}

/**
 * Formats a cutoff key into its display label.
 */
function getCutoffLabel(key: string): string {
  const [y, m, d] = key.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mi = Number(m) - 1;
  if (d === "01") return `${months[mi]} 1 – 15, ${y}`;
  const lastDay = new Date(Number(y), mi + 1, 0).getDate();
  return `${months[mi]} 16 – ${lastDay}, ${y}`;
}

/**
 * Builds the composite Time_Entries primary key (EmployeeID + MMDDYYYY).
 */
function buildCompositePunchId(employeeId: number, dateStr: string): string {
  const clean = normalizeDate(dateStr);
  if (clean.length < 10) return `${employeeId}-RAW`;
  const [y, m, d] = clean.split("-");
  return `${employeeId}${m}${d}${y}`;
}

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
    if (!normalized.includes(":")) continue;
    const minutes = timeToMinutes(normalized);
    if (!Number.isFinite(minutes)) continue;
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
    nameById.set(Number(emp["Employee ID"]), formatEmployeeName(emp.Name));
  }

  const grouped = new Map<string, RawTimeEntryRow[]>();
  for (const entry of entries) {
    const empId = Number(entry["Employee ID"]);
    const date = normalizeDate(entry["Time Entry"]);
    if (!Number.isFinite(empId) || !date) continue;
    const key = `${empId}|${date}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(entry);
    grouped.set(key, bucket);
  }

  const rows: PivotedDtrRow[] = [];
  for (const [key, group] of grouped) {
    const [employeeIdStr, date] = key.split("|");
    const employeeId = Number(employeeIdStr);
    const name = nameById.get(employeeId) ?? String(group[0]?.name || employeeId);

    const times = group.map((entry) => String(entry["Time Entry"] ?? "")).sort();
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

    const isIncomplete = filtered.length === 0 || filtered.length % 2 !== 0;
    const state: "Complete" | "Incomplete" = isIncomplete ? "Incomplete" : "Complete";

    rows.push({
      employeeId,
      name,
      date,
      t1: slots[0] ?? "",
      t2: slots[1] ?? "",
      t3: slots[2] ?? "",
      t4: slots[3] ?? "",
      t5: slots[4] ?? "",
      t6: slots[5] ?? "",
      slots,
      state,
    });
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId);
  return rows;
}

/**
 * Parses uploaded CSV text into normalized RawTimeEntryRow records.
 * Supports either (Employee ID, Time Entry) or (Employee ID, Date, Time) columns.
 */
function parseCsvTimeEntries(
  csvText: string,
  employees: EmployeeRow[]
): RawTimeEntryRow[] {
  const nameById = new Map<number, string>();
  for (const emp of employees) {
    nameById.set(Number(emp["Employee ID"]), formatEmployeeName(emp.Name));
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return [];

  const parsed: RawTimeEntryRow[] = [];
  const startIdx = /employee|id/i.test(lines[0]) ? 1 : 0;

  for (let i = startIdx; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.replace(/^["']|["']$/g, "").trim());
    if (cols.length < 2) continue;

    const empId = Number(cols[0]);
    if (!Number.isFinite(empId)) continue;

    let rawStamp = "";
    if (cols.length >= 3 && /\d{1,2}:\d{2}/.test(cols[2])) {
      const datePart = normalizeDate(cols[1]);
      const timePart = normalizeTime24(cols[2]);
      rawStamp = datePart && timePart ? `${datePart} ${timePart}` : `${cols[1]} ${cols[2]}`;
    } else {
      rawStamp = cols[1];
    }

    const cleanDate = normalizeDate(rawStamp);
    const cleanTime = normalizeTime24(rawStamp);
    if (!cleanDate || !cleanTime.includes(":")) continue;

    parsed.push({
      ID: buildCompositePunchId(empId, cleanDate),
      "Employee ID": empId,
      name: nameById.get(empId) ?? `Employee #${empId}`,
      "Time Entry": `${cleanDate} ${cleanTime}`,
    });
  }

  return parsed;
}

/**
 * Initializes the Stage 2 Attendance & DTR module with cutoff sync, date pagination,
 * color-coded 6-slot punches, CSV upload preview, and client-side persistence.
 */
async function initAttendanceDtr(): Promise<void> {
  const notice = document.getElementById("attendanceNotice");
  const roleBadge = document.getElementById("attendanceRoleBadge");
  const searchInput = document.getElementById("dtrSearch") as HTMLInputElement | null;
  const stateFilter = document.getElementById("dtrStateFilter") as HTMLSelectElement | null;
  const dateSelect = document.getElementById("dtrDateSelect") as HTMLSelectElement | null;
  const prevDateBtn = document.getElementById("btnPrevDate") as HTMLButtonElement | null;
  const nextDateBtn = document.getElementById("btnNextDate") as HTMLButtonElement | null;
  const modalBackdrop = document.getElementById("attendanceModalBackdrop");
  const modalTitle = document.getElementById("attendanceModalTitle");
  const modalForm = document.getElementById("attendanceModalForm") as HTMLFormElement | null;
  const modalClose = document.getElementById("attendanceModalClose");

  let baseEntries: RawTimeEntryRow[] = [];
  let baseEmployees: EmployeeRow[] = [];
  let entries: RawTimeEntryRow[] = [];
  let employees: EmployeeRow[] = [];
  let allPivotedRows: PivotedDtrRow[] = [];
  let activeCutoff = "";
  let pivotSortKey: keyof PivotedDtrRow = "date";
  let pivotSortDir: SortDirection = "asc";
  let rawSortKey: keyof RawTimeEntryRow = "Time Entry";
  let rawSortDir: SortDirection = "desc";

  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };

  /**
   * Opens the reusable monochrome modal dialog.
   */
  const openModal = (
    title: string,
    bodyHtml: string,
    onSubmit: (formData: FormData) => void
  ): void => {
    if (!modalBackdrop || !modalTitle || !modalForm) return;
    if (getActiveRole() === "HR") {
      setNotice("HR role is read-only. Switch to FINANCE in the top bar to log or upload punches.");
      return;
    }
    modalTitle.textContent = title;
    modalForm.innerHTML = bodyHtml;
    modalBackdrop.hidden = false;

    modalForm.onsubmit = (event: SubmitEvent) => {
      event.preventDefault();
      const formData = new FormData(modalForm);
      onSubmit(formData);
      modalBackdrop.hidden = true;
    };
  };

  const closeModal = (): void => {
    if (modalBackdrop) modalBackdrop.hidden = true;
  };

  modalClose?.addEventListener("click", closeModal);
  modalBackdrop?.addEventListener("click", (event: MouseEvent) => {
    if (event.target === modalBackdrop) closeModal();
  });
  document.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape" && modalBackdrop && !modalBackdrop.hidden) {
      closeModal();
    }
  });

  /**
   * Enforces FINANCE vs HR role permissions on Stage 2 write buttons.
   */
  const applyRolePermissions = (): void => {
    const isHr = getActiveRole() === "HR";
    if (roleBadge) {
      roleBadge.textContent = isHr ? "HR · READ-ONLY" : "FINANCE";
    }
    document
      .querySelectorAll<HTMLButtonElement>(
        '[data-action="log-punch"], [data-action="upload-csv"], [data-action="sync-biometrics"]'
      )
      .forEach((btn) => {
        btn.disabled = isHr;
        btn.title = isHr ? "Read-only in HR preview mode" : "";
      });
  };

  /**
   * Resolves effective entries and employees by applying any ejdi_demo_state overlay.
   */
  const syncMergedData = (): void => {
    const overlay = readDemoOverlay();
    employees = overlay.employees ?? baseEmployees;
    entries = overlay.timeEntries ?? baseEntries;
    allPivotedRows = pivotTimeEntries(entries, employees);

    const sourceEl = document.getElementById("lastSyncSourceValue");
    if (sourceEl && overlay.lastSyncSource) {
      sourceEl.textContent = overlay.lastSyncSource;
    }
  };

  /**
   * Synchronizes the header period selector with available cutoffs and sessionStorage.
   */
  const syncCutoffSelector = (): void => {
    const cutoffSet = new Set<string>();
    for (const entry of entries) {
      const key = getCutoffKey(normalizeDate(entry["Time Entry"]));
      if (key) cutoffSet.add(key);
    }
    const now = new Date();
    const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    cutoffSet.add(`${curMonth}-01`);
    cutoffSet.add(`${curMonth}-16`);

    const cutoffs = Array.from(cutoffSet).sort().reverse();
    const periodSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;

    let saved = "";
    try {
      saved = sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
    } catch {
      saved = "";
    }

    activeCutoff =
      saved && cutoffs.includes(saved)
        ? saved
        : periodSelect?.value && cutoffs.includes(periodSelect.value)
        ? periodSelect.value
        : cutoffs[0];

    if (periodSelect && cutoffs.length > 0) {
      periodSelect.innerHTML = cutoffs
        .map((c) => `<option value="${c}">${getCutoffLabel(c)}</option>`)
        .join("");
      periodSelect.value = activeCutoff;

      if (periodSelect.dataset.stage2Bound !== "true") {
        periodSelect.dataset.stage2Bound = "true";
        periodSelect.addEventListener("change", () => {
          activeCutoff = periodSelect.value;
          try {
            sessionStorage.setItem(PERIOD_STORAGE_KEY, activeCutoff);
          } catch {
            populateDatePager();
            renderAll();
            return;
          }
          populateDatePager();
          renderAll();
        });
      }
    }
  };

  /**
   * Populates the date-by-date pagination dropdown for the active cutoff.
   */
  const populateDatePager = (): void => {
    if (!dateSelect) return;
    const cutoffRows = allPivotedRows.filter(
      (r) => !activeCutoff || getCutoffKey(r.date) === activeCutoff
    );
    const dates = Array.from(new Set(cutoffRows.map((r) => r.date))).sort();
    const prevValue = dateSelect.value;

    dateSelect.innerHTML = [
      `<option value="ALL">All Dates (${dates.length} days)</option>`,
      ...dates.map((d) => `<option value="${d}">${d}</option>`),
    ].join("");

    if (prevValue !== "ALL" && dates.includes(prevValue)) {
      dateSelect.value = prevValue;
    } else {
      dateSelect.value = "ALL";
    }
    updateDatePagerButtons();
  };

  /**
   * Enables or disables Prev/Next date pagination buttons based on current date index.
   */
  const updateDatePagerButtons = (): void => {
    if (!dateSelect || !prevDateBtn || !nextDateBtn) return;
    const options = Array.from(dateSelect.options).map((o) => o.value);
    const idx = options.indexOf(dateSelect.value);
    prevDateBtn.disabled = options.length <= 1 || idx <= 0;
    nextDateBtn.disabled = options.length <= 1 || idx >= options.length - 1;
  };

  /**
   * Formats a single punch slot cell with semantic color coding (Shift vs Break vs Missing).
   */
  const renderSlotCell = (value: string | null, slotIndex: number): string => {
    if (!value) {
      return `<td class="mono"><span class="slot-badge slot-missing">—</span></td>`;
    }
    const isBreak = slotIndex >= 1 && slotIndex <= 4;
    const cls = isBreak ? "slot-badge slot-break" : "slot-badge slot-work";
    return `<td class="mono"><span class="${cls}">${escapeHtml(value)}</span></td>`;
  };

  /**
   * Renders the pivoted 6-slot DTR table, raw Time_Entries table, and KPI cards.
   */
  const renderAll = (): void => {
    const cutoffPivoted = allPivotedRows.filter(
      (r) => !activeCutoff || getCutoffKey(r.date) === activeCutoff
    );
    const cutoffRaw = entries.filter(
      (e) => !activeCutoff || getCutoffKey(normalizeDate(e["Time Entry"])) === activeCutoff
    );

    const totalEl = document.getElementById("totalEntriesValue");
    const totalSubEl = document.getElementById("totalEntriesSub");
    const slotsEl = document.getElementById("slotsPerDayValue");
    const incompleteEl = document.getElementById("incompleteDaysValue");
    const tabPivotedBtn = document.getElementById("tabPivotedBtn");
    const tabRawBtn = document.getElementById("tabRawBtn");

    if (totalEl) totalEl.textContent = cutoffRaw.length.toLocaleString();
    if (totalSubEl) {
      totalSubEl.textContent = `${entries.length.toLocaleString()} total across all cutoffs`;
    }
    if (slotsEl) slotsEl.textContent = `${SLOT_COUNT} Slots`;
    const incompleteCount = cutoffPivoted.filter((r) => r.state === "Incomplete").length;
    if (incompleteEl) incompleteEl.textContent = String(incompleteCount);
    if (tabPivotedBtn) {
      tabPivotedBtn.textContent = `Pivoted Daily DTR (${cutoffPivoted.length})`;
    }
    if (tabRawBtn) {
      tabRawBtn.textContent = `Raw Time_Entries (${cutoffRaw.length.toLocaleString()})`;
    }

    const tbody = document.getElementById("pivotedDtrBody");
    const pivotedTable = document.getElementById("pivotedDtrTable") as HTMLTableElement | null;
    if (tbody) {
      const query = (searchInput?.value || "").trim().toLowerCase();
      const stateVal = stateFilter?.value || "ALL";
      const dateVal = dateSelect?.value || "ALL";

      const filtered = cutoffPivoted.filter((r) => {
        const matchesQuery =
          !query ||
          String(r.employeeId).includes(query) ||
          r.name.toLowerCase().includes(query);
        const matchesState = stateVal === "ALL" || r.state === stateVal;
        const matchesDate = dateVal === "ALL" || r.date === dateVal;
        return matchesQuery && matchesState && matchesDate;
      });

      const pivotSortType = pivotSortKey === "employeeId" ? "number" : pivotSortKey === "date" ? "date" : "string";
      const sorted = sortRows(
        filtered,
        (r) => {
          if (pivotSortKey === "employeeId") return r.employeeId;
          if (pivotSortKey === "name") return r.name;
          if (pivotSortKey === "date") return r.date;
          if (pivotSortKey === "state") return r.state;
          const slotIndex = Number(String(pivotSortKey).slice(1)) - 1;
          return r.slots[slotIndex] ?? "";
        },
        pivotSortDir,
        pivotSortType
      );

      tbody.innerHTML = sorted
        .map(
          (r) => `
          <tr>
            <td class="mono">${escapeHtml(r.employeeId)}</td>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td class="mono">${escapeHtml(r.date)}</td>
            ${r.slots.map((s, idx) => renderSlotCell(s, idx)).join("")}
            <td>
              <span class="pill ${r.state === "Complete" ? "pill-dark" : "pill-outline"}">${r.state}</span>
            </td>
          </tr>`
        )
        .join("");

      if (pivotedTable && pivotedTable.dataset.sortBound !== "true") {
        pivotedTable.dataset.sortBound = "true";
        pivotedTable.querySelectorAll<HTMLTableCellElement>("th[data-sort-key]").forEach((th) => {
          if (!th.querySelector(".sort-indicator")) {
            const indicator = document.createElement("span");
            indicator.className = "sort-indicator";
            indicator.textContent = "⇅";
            th.appendChild(indicator);
          }
        });
        bindSortableHeaders(pivotedTable, (key, dir) => {
          pivotSortKey = key as keyof PivotedDtrRow;
          pivotSortDir = dir;
          renderAll();
        });
      }
    }

    const rawBody = document.getElementById("rawEntriesBody");
    const rawTable = document.getElementById("rawEntriesTable") as HTMLTableElement | null;
    if (rawBody) {
      const rawSortType = rawSortKey === "Employee ID" ? "number" : rawSortKey === "Time Entry" ? "date" : "string";
      const sortedRaw = sortRows(cutoffRaw, rawSortKey, rawSortDir, rawSortType);
      rawBody.innerHTML = sortedRaw
        .slice(0, 500)
        .map(
          (r) => `
          <tr>
            <td class="mono">${escapeHtml(r.ID)}</td>
            <td class="mono">${escapeHtml(r["Employee ID"])}</td>
            <td>${escapeHtml(r.name)}</td>
            <td class="mono">${escapeHtml(r["Time Entry"])}</td>
          </tr>`
        )
        .join("");

      if (rawTable && rawTable.dataset.sortBound !== "true") {
        rawTable.dataset.sortBound = "true";
        rawTable.querySelectorAll<HTMLTableCellElement>("th[data-sort-key]").forEach((th) => {
          if (!th.querySelector(".sort-indicator")) {
            const indicator = document.createElement("span");
            indicator.className = "sort-indicator";
            indicator.textContent = "⇅";
            th.appendChild(indicator);
          }
        });
        bindSortableHeaders(rawTable, (key, dir) => {
          rawSortKey = key as keyof RawTimeEntryRow;
          rawSortDir = dir;
          renderAll();
        });
      }
    }

    applyRolePermissions();
  };

  /**
   * Wires tab switching between Pivoted and Raw views.
   */
  const setupTabs = (): void => {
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
  };

  /**
   * Wires manual punch logging, CSV file upload preview, biometrics sync, and clean pivot.
   */
  const bindActions = (): void => {
    document
      .querySelector<HTMLButtonElement>('[data-action="log-punch"]')
      ?.addEventListener("click", () => {
        const empOptions = employees
          .slice()
          .sort((a, b) => Number(a["Employee ID"]) - Number(b["Employee ID"]))
          .map(
            (e) =>
              `<option value="${escapeHtml(e["Employee ID"])}">${escapeHtml(e["Employee ID"])} · ${escapeHtml(formatEmployeeName(e.Name))}</option>`
          )
          .join("");
        const defaultDate = activeCutoff || new Date().toISOString().slice(0, 10);

        openModal(
          "Log Biometric Time Punch",
          `
            <label class="modal-field">
              <span>Employee</span>
              <select name="employeeId" required>${empOptions}</select>
            </label>
            <label class="modal-field">
              <span>Work Date</span>
              <input type="date" name="workDate" value="${defaultDate}" required />
            </label>
            <label class="modal-field">
              <span>Punch Time (24-Hour)</span>
              <input type="time" name="punchTime" step="1" value="08:00:00" required />
            </label>
            <div class="modal-actions">
              <button type="submit" class="btn-primary">Append Punch</button>
            </div>
          `,
          (formData) => {
            const employeeId = Number(formData.get("employeeId"));
            const workDate = String(formData.get("workDate") || "").trim();
            const punchTime = normalizeTime24(String(formData.get("punchTime") || ""));
            if (!Number.isFinite(employeeId) || !workDate || !punchTime) return;

            const matchedEmp = employees.find((e) => Number(e["Employee ID"]) === employeeId);
            const empName = matchedEmp
              ? formatEmployeeName(matchedEmp.Name)
              : `Employee #${employeeId}`;

            const newEntry: RawTimeEntryRow = {
              ID: buildCompositePunchId(employeeId, workDate),
              "Employee ID": employeeId,
              name: empName,
              "Time Entry": `${workDate} ${punchTime}`,
            };

            const nextEntries = [...entries, newEntry];
            writeDemoOverlay({
              timeEntries: nextEntries,
              lastSyncSource: "Manual_Punch_Log",
            });
            syncMergedData();
            syncCutoffSelector();
            populateDatePager();
            renderAll();
            setNotice(`Logged punch ${workDate} ${punchTime} for Employee #${employeeId}.`);
          }
        );
      });

    document
      .querySelector<HTMLButtonElement>('[data-action="upload-csv"]')
      ?.addEventListener("click", () => {
        if (getActiveRole() === "HR") {
          setNotice("HR role is read-only. Switch to FINANCE to upload biometric logs.");
          return;
        }
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".csv,.txt";
        input.addEventListener("change", async (event: Event) => {
          const file = (event.target as HTMLInputElement).files?.[0];
          if (!file) return;

          const text = await file.text();
          const parsedRows = parseCsvTimeEntries(text, employees);

          if (parsedRows.length === 0) {
            setNotice(
              `No valid rows found in "${file.name}". Expected columns: Employee ID, Time Entry (YYYY-MM-DD HH:mm:ss).`
            );
            return;
          }

          const previewHtml = parsedRows
            .slice(0, 8)
            .map(
              (r) =>
                `<tr><td class="mono">${escapeHtml(r["Employee ID"])}</td><td>${escapeHtml(r.name)}</td><td class="mono">${escapeHtml(r["Time Entry"])}</td></tr>`
            )
            .join("");

          openModal(
            `CSV Upload Preview · ${file.name}`,
            `
              <p class="modal-hint">Parsed <strong>${parsedRows.length}</strong> valid biometric punch records ready to append to demo state.</p>
              <div class="preview-table-wrap">
                <table class="db-table">
                  <thead>
                    <tr>
                      <th>Emp ID</th>
                      <th>Employee</th>
                      <th>Time Entry</th>
                    </tr>
                  </thead>
                  <tbody>${previewHtml}</tbody>
                </table>
              </div>
              <div class="modal-actions">
                <button type="submit" class="btn-primary">Import ${parsedRows.length} Punches</button>
              </div>
            `,
            () => {
              const nextEntries = [...entries, ...parsedRows];
              writeDemoOverlay({
                timeEntries: nextEntries,
                lastSyncSource: `CSV:${file.name}`,
              });
              syncMergedData();
              syncCutoffSelector();
              populateDatePager();
              renderAll();
              setNotice(`Imported ${parsedRows.length} punches from "${file.name}" into demo state.`);
            }
          );
        });
        input.click();
      });

    document
      .querySelector<HTMLButtonElement>('[data-action="clean-pivot"]')
      ?.addEventListener("click", () => {
        syncMergedData();
        populateDatePager();
        renderAll();
        setNotice(
          `Re-ran 10-minute anti-spam filter & 6-slot pivot across ${entries.length.toLocaleString()} raw entries.`
        );
      });

    document
      .querySelector<HTMLButtonElement>('[data-action="sync-biometrics"]')
      ?.addEventListener("click", async () => {
        if (getActiveRole() === "HR") return;
        setNotice("Syncing punches from biometrics device...");
        try {
          await runBiometricsSync();
          await reload(true);
          writeDemoOverlay({ lastSyncSource: "Biometrics_Sync" });
          const sourceEl = document.getElementById("lastSyncSourceValue");
          if (sourceEl) sourceEl.textContent = "Biometrics_Sync";
          setNotice("Biometrics sync complete.");
        } catch (err) {
          setNotice(err instanceof Error ? err.message : "Biometrics sync failed.");
        }
      });
  };

  /**
   * Loads Time_Entries and Employees via PayrollStore and applies local demo overlays.
   */
  const reload = async (forceRefresh = false): Promise<void> => {
    setNotice("Loading Time_Entries and Employees...");
    try {
      const [entryData, empData] = await Promise.all([
        PayrollStore.getTable<RawTimeEntryRow>("Time_Entries", {
          forceRefresh,
          onRevalidated: (freshRows) => {
            baseEntries = freshRows as RawTimeEntryRow[];
            syncMergedData();
            syncCutoffSelector();
            populateDatePager();
            renderAll();
          },
        }),
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh,
          onRevalidated: (freshRows) => {
            baseEmployees = freshRows as EmployeeRow[];
            syncMergedData();
            syncCutoffSelector();
            populateDatePager();
            renderAll();
          },
        }),
      ]);

      baseEntries = entryData;
      baseEmployees = empData;
      syncMergedData();
      syncCutoffSelector();
      populateDatePager();
      renderAll();

      const cutoffRows = allPivotedRows.filter(
        (r) => !activeCutoff || getCutoffKey(r.date) === activeCutoff
      );
      const incomplete = cutoffRows.filter((r) => r.state === "Incomplete").length;
      setNotice(
        `Loaded ${cutoffRows.length} daily DTR rows for ${getCutoffLabel(activeCutoff)} (${incomplete} incomplete).`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to load Time_Entries or Employees.");
    }
  };

  prevDateBtn?.addEventListener("click", () => {
    if (!dateSelect) return;
    const idx = dateSelect.selectedIndex;
    if (idx > 0) {
      dateSelect.selectedIndex = idx - 1;
      updateDatePagerButtons();
      renderAll();
    }
  });

  nextDateBtn?.addEventListener("click", () => {
    if (!dateSelect) return;
    const idx = dateSelect.selectedIndex;
    if (idx < dateSelect.options.length - 1) {
      dateSelect.selectedIndex = idx + 1;
      updateDatePagerButtons();
      renderAll();
    }
  });

  dateSelect?.addEventListener("change", () => {
    updateDatePagerButtons();
    renderAll();
  });

  searchInput?.addEventListener("input", renderAll);
  stateFilter?.addEventListener("change", renderAll);

  document.addEventListener("headerready", () => {
    syncCutoffSelector();
    populateDatePager();
    renderAll();
  });

  document.addEventListener("rolechange", () => {
    applyRolePermissions();
    setNotice(
      getActiveRole() === "HR"
        ? "HR Read-Only Preview enabled — DTR uploads and punch logging are locked."
        : "FINANCE Full Control enabled — DTR uploads and punch logging are active."
    );
  });

  setupTabs();
  bindActions();
  await reload(false);
}

void initAttendanceDtr();
initTheme();