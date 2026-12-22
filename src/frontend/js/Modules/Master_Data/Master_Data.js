import { PayrollStore } from "../../shared/store.js";
import { fetchAccessTableSafe } from "../../shared/sheetsApi.js";
import { requireAuth, getActorLabel } from "../../shared/auth.js";
import { formatEmployeeName, normalizeComponentType, normalizeDate, normalizeTimestamp, } from "../../shared/dateUtils.js";
import { bindSortableHeaders, sortRows } from "../../shared/tableSort.js";
import { DEFAULT_CUTOFF_CONFIG, getCutoffConfig, getCutoffLabel, getCutoffRange, setCachedCutoffConfig, } from "../../shared/payrollEngine.js";
import { initTheme } from "../../shared/theme.js";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
/**
 * Escapes HTML special characters before interpolating spreadsheet values into table markup.
 */
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
/**
 * Formats a numeric value as Philippine Peso currency.
 */
function formatPeso(amount) {
    const num = Number(amount ?? 0);
    if (Number.isNaN(num))
        return "₱0.00";
    return `₱${num.toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}
function formatEffectiveRange(rawFrom, rawTo) {
    if (rawTo !== undefined) {
        const from = normalizeDate(rawFrom);
        const to = normalizeDate(rawTo);
        return from && to ? `${from} – ${to}` : from || to || "—";
    }
    const text = String(rawFrom ?? "").trim();
    if (!text)
        return "—";
    const parts = text.split(/\s*[–—]\s*|\s+to\s+/i);
    if (parts.length === 2) {
        const from = normalizeDate(parts[0]);
        const to = normalizeDate(parts[1]);
        if (from && to)
            return `${from} – ${to}`;
    }
    return normalizeDate(text) || text;
}
/**
 * Reads the active preview role from sessionStorage, defaulting to FINANCE.
 */
function getActiveRole() {
    try {
        const raw = (sessionStorage.getItem(ROLE_STORAGE_KEY) || "FINANCE").toUpperCase();
        return raw === "HR" ? "HR" : "FINANCE";
    }
    catch {
        return "FINANCE";
    }
}
/**
 * Returns the active user identifier for Updates sheet audit stamps.
 */
function getUpdatedBy() {
    return getActorLabel();
}
/**
 * Hashes a plaintext password using SHA-256 into a 64-character lowercase hex string.
 */
async function hashPasswordSha256(raw) {
    if (!raw || /^[a-f0-9]{64}$/i.test(raw)) {
        return raw.toLowerCase();
    }
    const encoder = new TextEncoder();
    const data = encoder.encode(raw);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}
/**
 * Initializes the Stage 1 Master Data & Policy Setup module backed by live Google Sheets mutations.
 */
async function initMasterData() {
    const notice = document.getElementById("masterNotice");
    const empSearch = document.getElementById("empSearch");
    const empStatusFilter = document.getElementById("empStatusFilter");
    const compEmpFilter = document.getElementById("compEmpFilter");
    const tabEmployeesBtn = document.getElementById("tabEmployeesBtn");
    const masterRoleBadge = document.getElementById("masterRoleBadge");
    const modalBackdrop = document.getElementById("masterModalBackdrop");
    const modalTitle = document.getElementById("masterModalTitle");
    const modalForm = document.getElementById("masterModalForm");
    const modalClose = document.getElementById("masterModalClose");
    let employees = [];
    let components = [];
    let compensation = [];
    let schedules = [];
    let scheduleHistory = [];
    let customBreaks = [];
    let settings = [];
    let holidays = [];
    let accessRows = [];
    let empSortKey = "Employee ID";
    let empSortDir = "asc";
    let compDefSortKey = "Component_Name";
    let compDefSortDir = "asc";
    let compSortKey = "Employee ID";
    let compSortDir = "asc";
    let schedSortKey = "Schedule ID";
    let schedSortDir = "asc";
    /**
     * Updates the status notice banner at the bottom of the Master Data workspace.
     */
    const setNotice = (message) => {
        if (notice)
            notice.textContent = message;
    };
    /**
     * Opens the reusable monochrome dialog modal with custom form HTML and async submit callback.
     */
    const openModal = (title, bodyHtml, onSubmit) => {
        if (!modalBackdrop || !modalTitle || !modalForm)
            return;
        if (getActiveRole() === "HR") {
            setNotice("HR role is read-only. Switch to FINANCE in the top bar to edit Master Data.");
            return;
        }
        modalTitle.textContent = title;
        modalForm.innerHTML = bodyHtml;
        modalBackdrop.hidden = false;
        modalForm.querySelector("input, select, textarea")?.focus();
        modalForm.onsubmit = async (event) => {
            event.preventDefault();
            const submitBtn = modalForm.querySelector('button[type="submit"]');
            const originalText = submitBtn?.textContent || "Save";
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = "Saving...";
            }
            try {
                const formData = new FormData(modalForm);
                await onSubmit(formData);
                modalBackdrop.hidden = true;
            }
            catch (err) {
                setNotice(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
            }
            finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        };
    };
    /**
     * Closes the active modal dialog.
     */
    const closeModal = () => {
        if (modalBackdrop)
            modalBackdrop.hidden = true;
    };
    modalClose?.addEventListener("click", closeModal);
    modalBackdrop?.addEventListener("click", (event) => {
        if (event.target === modalBackdrop)
            closeModal();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && modalBackdrop && !modalBackdrop.hidden) {
            closeModal();
        }
    });
    /**
     * Enforces FINANCE vs HR role permissions on all write actions across Stage 1.
     */
    const applyRolePermissions = () => {
        const isHr = getActiveRole() === "HR";
        if (masterRoleBadge) {
            masterRoleBadge.textContent = isHr ? "HR · READ-ONLY" : "FINANCE";
        }
        const writeButtons = document.querySelectorAll("[data-action], #btnGrantAccess, [data-access-edit], [data-access-remove], [data-emp-toggle]");
        writeButtons.forEach((btn) => {
            btn.disabled = isHr;
            btn.title = isHr ? "Read-only in HR preview mode" : "";
        });
    };
    /**
     * Populates the employee filter dropdown inside the Compensation tab.
     */
    const syncCompEmployeeDropdown = () => {
        if (!compEmpFilter)
            return;
        const currentVal = compEmpFilter.value || "ALL";
        const options = employees
            .slice()
            .sort((a, b) => Number(a["Employee ID"]) - Number(b["Employee ID"]))
            .map((emp) => `<option value="${escapeHtml(emp["Employee ID"])}">${escapeHtml(emp["Employee ID"])} · ${escapeHtml(formatEmployeeName(emp.Name))}</option>`);
        compEmpFilter.innerHTML = `<option value="ALL">All Employees (${employees.length})</option>${options.join("")}`;
        if (currentVal === "ALL" ||
            employees.some((e) => String(e["Employee ID"]) === currentVal)) {
            compEmpFilter.value = currentVal;
        }
    };
    /**
     * Renders the filtered, sortable Employees table and binds inline status toggle buttons.
     */
    const renderEmployees = () => {
        const tbody = document.getElementById("employeesTableBody");
        const table = document.getElementById("employeesTable");
        if (!tbody)
            return;
        const query = (empSearch?.value || "").trim().toLowerCase();
        const status = empStatusFilter?.value || "ALL";
        const mapped = employees.map((emp) => ({
            ...emp,
            formattedName: formatEmployeeName(emp.Name),
        }));
        const filtered = mapped.filter((emp) => {
            const empStatus = String(emp.Status ?? "").trim();
            const matchesStatus = status === "ALL" || empStatus === status;
            const uiName = emp.formattedName.toLowerCase();
            const rawName = String(emp.Name ?? "").toLowerCase();
            const matchesQuery = !query ||
                String(emp["Employee ID"]).includes(query) ||
                uiName.includes(query) ||
                rawName.includes(query);
            return matchesStatus && matchesQuery;
        });
        const empSortType = empSortKey === "Employee ID" || empSortKey === "Role" ? "number" : "string";
        const sorted = sortRows(filtered, empSortKey, empSortDir, empSortType);
        if (tabEmployeesBtn) {
            tabEmployeesBtn.textContent = `Employees (${employees.length})`;
        }
        tbody.innerHTML = sorted
            .map((emp) => {
            const isActive = String(emp.Status ?? "").trim() === "Active";
            return `
          <tr>
            <td class="mono">${escapeHtml(emp["Employee ID"])}</td>
            <td><strong>${escapeHtml(emp.formattedName)}</strong></td>
            <td class="mono">${escapeHtml(emp.Name)}</td>
            <td>${escapeHtml(emp.Role)}</td>
            <td><span class="pill pill-outline">${escapeHtml(emp.Base_Schedule)}</span></td>
            <td><span class="pill ${isActive ? "pill-dark" : "pill-muted"}">${escapeHtml(emp.Status)}</span></td>
            <td>
              <button type="button" class="btn-outline btn-xs" data-emp-toggle="${escapeHtml(emp["Employee ID"])}">
                ${isActive ? "Deactivate" : "Activate"}
              </button>
            </td>
          </tr>`;
        })
            .join("");
        if (table && table.dataset.sortBound !== "true") {
            table.dataset.sortBound = "true";
            table.querySelectorAll("th[data-sort-key]").forEach((th) => {
                if (!th.querySelector(".sort-indicator")) {
                    const indicator = document.createElement("span");
                    indicator.className = "sort-indicator";
                    indicator.textContent = "⇅";
                    th.appendChild(indicator);
                }
            });
            bindSortableHeaders(table, (key, dir) => {
                empSortKey = key;
                empSortDir = dir;
                renderEmployees();
            });
        }
        document.querySelectorAll("[data-emp-toggle]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                if (getActiveRole() === "HR")
                    return;
                const empId = Number(btn.dataset.empToggle);
                const target = employees.find((emp) => Number(emp["Employee ID"]) === empId);
                if (!target)
                    return;
                const nextStatus = String(target.Status ?? "").trim() === "Active" ? "Inactive" : "Active";
                btn.disabled = true;
                setNotice(`Updating status for Employee #${empId}...`);
                try {
                    await PayrollStore.mutateTable({
                        action: "updateRow",
                        table: "Employees",
                        keyColumn: "Employee ID",
                        keyValue: empId,
                        row: { Status: nextStatus },
                        updatedBy: getUpdatedBy(),
                    });
                    employees = await PayrollStore.getTable("Employees", { forceRefresh: true });
                    renderEmployees();
                    setNotice(`Updated status for Employee #${empId} to ${nextStatus} in Google Sheets.`);
                }
                catch (err) {
                    btn.disabled = false;
                    setNotice(`Failed to update Employee #${empId}: ${err instanceof Error ? err.message : String(err)}`);
                }
            });
        });
        syncCompEmployeeDropdown();
        applyRolePermissions();
    };
    /**
     * Renders Pay_Components, per-employee summary cards, and Compensation assignments.
     */
    const renderCompensation = () => {
        const compBody = document.getElementById("componentsTableBody");
        const compTable = document.getElementById("componentsTable");
        const assignBody = document.getElementById("compensationTableBody");
        const assignTable = document.getElementById("compensationTable");
        const cardsStrip = document.getElementById("compSummaryCards");
        if (compBody) {
            const sortedDefs = sortRows(components, compDefSortKey, compDefSortDir);
            compBody.innerHTML = sortedDefs
                .map((c) => {
                const type = normalizeComponentType(c.Type);
                return `
            <tr>
              <td><strong>${escapeHtml(c.Component_Name)}</strong></td>
              <td><span class="pill ${type === "ADD" ? "pill-dark" : "pill-outline"}">${type}</span></td>
              <td>${escapeHtml(c.Default_Frequency)}</td>
              <td title="${escapeHtml(c.Description || "")}">${escapeHtml(c.Description || "—")}</td>
            </tr>`;
            })
                .join("");
            if (compTable && compTable.dataset.sortBound !== "true") {
                compTable.dataset.sortBound = "true";
                compTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
                    if (!th.querySelector(".sort-indicator")) {
                        const indicator = document.createElement("span");
                        indicator.className = "sort-indicator";
                        indicator.textContent = "⇅";
                        th.appendChild(indicator);
                    }
                });
                bindSortableHeaders(compTable, (key, dir) => {
                    compDefSortKey = key;
                    compDefSortDir = dir;
                    renderCompensation();
                });
            }
        }
        const selectedEmp = compEmpFilter?.value || "ALL";
        const visibleComps = selectedEmp === "ALL"
            ? compensation
            : compensation.filter((c) => String(c["Employee ID"]) === selectedEmp);
        if (cardsStrip) {
            const totalAdd = visibleComps
                .filter((c) => normalizeComponentType(c.Type) === "ADD")
                .reduce((sum, c) => sum + (Number(c.Amount) || 0), 0);
            const totalDeduct = visibleComps
                .filter((c) => normalizeComponentType(c.Type) !== "ADD")
                .reduce((sum, c) => sum + (Number(c.Amount) || 0), 0);
            const coveredEmployees = new Set(visibleComps.map((c) => Number(c["Employee ID"]))).size;
            cardsStrip.innerHTML = `
        <div class="mini-kpi">
          <span class="mini-kpi-label">Active Items</span>
          <strong class="mini-kpi-val">${visibleComps.length}</strong>
        </div>
        <div class="mini-kpi">
          <span class="mini-kpi-label">Total ADD Rates</span>
          <strong class="mini-kpi-val">${formatPeso(totalAdd)}</strong>
        </div>
        <div class="mini-kpi">
          <span class="mini-kpi-label">Total DEDUCT Rates</span>
          <strong class="mini-kpi-val">${formatPeso(totalDeduct)}</strong>
        </div>
        <div class="mini-kpi">
          <span class="mini-kpi-label">Employees Covered</span>
          <strong class="mini-kpi-val">${coveredEmployees}</strong>
        </div>
      `;
        }
        if (assignBody) {
            const compSortType = compSortKey === "Amount" || compSortKey === "Employee ID"
                ? "number"
                : compSortKey === "Effective_Date"
                    ? "date"
                    : "string";
            const sortedComps = sortRows(visibleComps, compSortKey, compSortDir, compSortType);
            assignBody.innerHTML = sortedComps
                .map((item) => {
                const type = normalizeComponentType(item.Type);
                return `
            <tr>
              <td class="mono">${escapeHtml(item["Employee ID"])}</td>
              <td><span class="pill ${type === "ADD" ? "pill-dark" : "pill-outline"}">${type}</span></td>
              <td title="${escapeHtml(item.Description)}">${escapeHtml(item.Description)}</td>
              <td class="num">${formatPeso(item.Amount)}</td>
              <td>${escapeHtml(item.Frequency)}</td>
              <td class="mono">${escapeHtml(formatEffectiveRange(item.Effective_Date))}</td>
            </tr>`;
            })
                .join("");
            if (assignTable && assignTable.dataset.sortBound !== "true") {
                assignTable.dataset.sortBound = "true";
                assignTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
                    if (!th.querySelector(".sort-indicator")) {
                        const indicator = document.createElement("span");
                        indicator.className = "sort-indicator";
                        indicator.textContent = "⇅";
                        th.appendChild(indicator);
                    }
                });
                bindSortableHeaders(assignTable, (key, dir) => {
                    compSortKey = key;
                    compSortDir = dir;
                    renderCompensation();
                });
            }
        }
    };
    /**
     * Renders Schedules, Schedule_History, and Custom_Breaks tables.
     */
    const renderSchedules = () => {
        const schedBody = document.getElementById("schedulesTableBody");
        const schedTable = document.getElementById("schedulesTable");
        const historyBody = document.getElementById("scheduleHistoryTableBody");
        const breaksBody = document.getElementById("customBreaksTableBody");
        if (schedBody) {
            const schedSortType = schedSortKey === "Grace Period" ? "number" : "string";
            const sortedScheds = sortRows(schedules, schedSortKey, schedSortDir, schedSortType);
            schedBody.innerHTML = sortedScheds
                .map((s) => {
                const grace = s["Grace Period"] ?? 0;
                return `
            <tr>
              <td><strong>${escapeHtml(s["Schedule ID"])}</strong></td>
              <td title="${escapeHtml(s.Monday || "Rest Day")}">${escapeHtml(s.Monday || "Rest Day")}</td>
              <td title="${escapeHtml(s.Saturday || "Rest Day")}">${escapeHtml(s.Saturday || "Rest Day")}</td>
              <td title="${escapeHtml(s.Sunday || "Rest Day")}">${escapeHtml(s.Sunday || "Rest Day")}</td>
              <td class="num">${escapeHtml(grace)}</td>
            </tr>`;
            })
                .join("");
            if (schedTable && schedTable.dataset.sortBound !== "true") {
                schedTable.dataset.sortBound = "true";
                schedTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
                    if (!th.querySelector(".sort-indicator")) {
                        const indicator = document.createElement("span");
                        indicator.className = "sort-indicator";
                        indicator.textContent = "⇅";
                        th.appendChild(indicator);
                    }
                });
                bindSortableHeaders(schedTable, (key, dir) => {
                    schedSortKey = key;
                    schedSortDir = dir;
                    renderSchedules();
                });
            }
        }
        if (historyBody) {
            historyBody.innerHTML =
                scheduleHistory
                    .map((h) => `
            <tr>
              <td class="mono">${escapeHtml(h["Employee ID"])}</td>
              <td><strong>${escapeHtml(h["Schedule ID"])}</strong></td>
              <td class="mono">${escapeHtml(formatEffectiveRange(h.Effective_From, h.Effective_To))}</td>
            </tr>`)
                    .join("") ||
                    `<tr><td colspan="3" class="empty-cell">No schedule overrides found.</td></tr>`;
        }
        if (breaksBody) {
            breaksBody.innerHTML =
                customBreaks
                    .map((b) => `
            <tr>
              <td class="mono">${escapeHtml(b["Employee ID"])}</td>
              <td class="num">${escapeHtml(b["Break 1 Mins"])}</td>
              <td class="num">${escapeHtml(b["Break 2 Mins"])}</td>
              <td class="mono">${escapeHtml(formatEffectiveRange(b.Effective_From, b.Effective_To))}</td>
            </tr>`)
                    .join("") ||
                    `<tr><td colspan="4" class="empty-cell">No custom break rules found.</td></tr>`;
        }
    };
    const populateCutoffSelectOptions = (select, isEnd) => {
        if (!select || select.options.length > 0)
            return;
        for (let day = 1; day <= 31; day++) {
            const opt = document.createElement("option");
            opt.value = String(day);
            opt.textContent = isEnd && day === 31 ? "31 (End)" : String(day);
            select.appendChild(opt);
        }
    };
    const expandDaySet = (start, end) => {
        const days = new Set();
        if (start <= end) {
            for (let d = start; d <= end; d++)
                days.add(d);
        }
        else {
            for (let d = start; d <= 31; d++)
                days.add(d);
            for (let d = 1; d <= end; d++)
                days.add(d);
        }
        return days;
    };
    const validateCutoffValues = (c1Start, c1End, c2Start, c2End) => {
        const vals = [c1Start, c1End, c2Start, c2End];
        if (vals.some((v) => !Number.isInteger(v) || v < 1 || v > 31)) {
            return "All cutoff days must be whole numbers between 1 and 31.";
        }
        if (c1Start === c1End || c2Start === c2End) {
            return "Start Day and End Day cannot be the same day.";
        }
        const set1 = expandDaySet(c1Start, c1End);
        const set2 = expandDaySet(c2Start, c2End);
        for (const d of set1) {
            if (set2.has(d)) {
                return `1st Cutoff and 2nd Cutoff overlap on day ${d}. Please adjust the ranges.`;
            }
        }
        return null;
    };
    const updateCutoffPreviewAndValidation = (statusOverride) => {
        const c1StartEl = document.getElementById("cutoff1Start");
        const c1EndEl = document.getElementById("cutoff1End");
        const c2StartEl = document.getElementById("cutoff2Start");
        const c2EndEl = document.getElementById("cutoff2End");
        const p1El = document.getElementById("cutoff1Preview");
        const p2El = document.getElementById("cutoff2Preview");
        const statusEl = document.getElementById("cutoffStatusMsg");
        const saveBtn = document.getElementById("btnSaveCutoffs");
        const c1Start = Number(c1StartEl?.value || DEFAULT_CUTOFF_CONFIG.c1Start);
        const c1End = Number(c1EndEl?.value || DEFAULT_CUTOFF_CONFIG.c1End);
        const c2Start = Number(c2StartEl?.value || DEFAULT_CUTOFF_CONFIG.c2Start);
        const c2End = Number(c2EndEl?.value || DEFAULT_CUTOFF_CONFIG.c2End);
        const previewSettings = [
            { Parameter: "Cutoff_1_Start", Value: c1Start },
            { Parameter: "Cutoff_1_End", Value: c1End },
            { Parameter: "Cutoff_2_Start", Value: c2Start },
            { Parameter: "Cutoff_2_End", Value: c2End },
        ];
        const now = new Date();
        const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        const c1Key = `${ym}-01`;
        const c2Key = `${ym}-16`;
        const c1Range = getCutoffRange(c1Key, previewSettings);
        const c2Range = getCutoffRange(c2Key, previewSettings);
        const c1Cross = c1Range.start.slice(0, 7) !== c1Range.end.slice(0, 7);
        const c2Cross = c2Range.start.slice(0, 7) !== c2Range.end.slice(0, 7);
        const c2YearRoll = c2Range.start.slice(0, 4) !== c2Range.end.slice(0, 4);
        if (p1El) {
            p1El.textContent = `1st Cutoff preview: ${getCutoffLabel(c1Key, previewSettings)}${c1Cross ? " (crosses month)" : ""}`;
        }
        if (p2El) {
            const note = c2YearRoll
                ? " (crosses month & Dec → Jan year rollover)"
                : c2Cross
                    ? " (crosses month)"
                    : "";
            p2El.textContent = `2nd Cutoff preview: ${getCutoffLabel(c2Key, previewSettings)}${note}`;
        }
        const activePresetKey = `${c1Start}-${c1End}-${c2Start}-${c2End}`;
        document.querySelectorAll("[data-cutoff-preset]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.cutoffPreset === activePresetKey);
        });
        const isHr = getActiveRole() === "HR";
        const validationError = validateCutoffValues(c1Start, c1End, c2Start, c2End);
        if (saveBtn)
            saveBtn.disabled = isHr || Boolean(validationError);
        if (statusEl) {
            statusEl.classList.remove("is-error", "is-success");
            if (validationError) {
                statusEl.textContent = validationError;
                statusEl.classList.add("is-error");
            }
            else if (statusOverride && statusOverride.text) {
                statusEl.textContent = statusOverride.text;
                if (statusOverride.kind === "error")
                    statusEl.classList.add("is-error");
                else if (statusOverride.kind === "success")
                    statusEl.classList.add("is-success");
            }
            else {
                statusEl.textContent = isHr ? "Read-only in HR mode." : "";
            }
        }
    };
    const renderCutoffCard = () => {
        const c1StartEl = document.getElementById("cutoff1Start");
        const c1EndEl = document.getElementById("cutoff1End");
        const c2StartEl = document.getElementById("cutoff2Start");
        const c2EndEl = document.getElementById("cutoff2End");
        const resetBtn = document.getElementById("btnResetCutoffs");
        populateCutoffSelectOptions(c1StartEl, false);
        populateCutoffSelectOptions(c1EndEl, true);
        populateCutoffSelectOptions(c2StartEl, false);
        populateCutoffSelectOptions(c2EndEl, true);
        const cfg = getCutoffConfig(settings);
        if (c1StartEl)
            c1StartEl.value = String(cfg.c1Start);
        if (c1EndEl)
            c1EndEl.value = String(cfg.c1End);
        if (c2StartEl)
            c2StartEl.value = String(cfg.c2Start);
        if (c2EndEl)
            c2EndEl.value = String(cfg.c2End);
        const isHr = getActiveRole() === "HR";
        [c1StartEl, c1EndEl, c2StartEl, c2EndEl].forEach((el) => {
            if (el)
                el.disabled = isHr;
        });
        if (resetBtn)
            resetBtn.disabled = isHr;
        document.querySelectorAll("[data-cutoff-preset]").forEach((btn) => {
            btn.disabled = isHr;
        });
        updateCutoffPreviewAndValidation();
    };
    /**
     * Renders editable Settings inputs, Holidays, and Access Control rows.
     */
    const renderSettingsAndAccess = () => {
        const settingsBody = document.getElementById("settingsTableBody");
        const accessBody = document.getElementById("accessTableBody");
        if (settingsBody) {
            setCachedCutoffConfig(settings);
            const isHr = getActiveRole() === "HR";
            const nonCutoffSettings = settings.filter((s) => !String(s.Parameter ?? "").trim().startsWith("Cutoff_"));
            const settingsHtml = nonCutoffSettings.map((s) => {
                const param = String(s.Parameter ?? "").trim();
                const unit = param === "OT_Multiplier" ? "×" : "%";
                return `
          <tr>
            <td><span class="schema-tag">Settings</span></td>
            <td class="mono">${escapeHtml(param)}</td>
            <td class="num">
              <input
                type="number"
                step="0.01"
                class="inline-rate-input"
                data-setting-param="${escapeHtml(param)}"
                value="${escapeHtml(s.Value)}"
                aria-label="${escapeHtml(param)} value"
                ${isHr ? "disabled" : ""}
              />
            </td>
            <td>${unit}</td>
            <td></td>
          </tr>`;
            });
            const holidayHtml = holidays.map((h, idx) => {
                const isRegular = String(h.Type ?? "").trim() === "Regular";
                const rule = String(h.Rule ?? "").trim() || "Additional Compensation";
                return `
          <tr>
            <td><span class="schema-tag">Holidays</span></td>
            <td class="mono">${escapeHtml(normalizeDate(h.Date))}</td>
            <td title="${escapeHtml(h["Holiday Name"])}">${escapeHtml(h["Holiday Name"])}</td>
            <td>
              <span class="pill ${isRegular ? "pill-dark" : "pill-outline"}">${escapeHtml(h.Type)} (${isRegular ? "+100%" : "+30%"})</span>
              <span class="schema-tag">${escapeHtml(rule)}</span>
            </td>
            <td>
              <button type="button" class="btn-outline btn-xs" data-edit-holiday="${idx}">Edit</button>
            </td>
          </tr>`;
            });
            settingsBody.innerHTML = [...settingsHtml, ...holidayHtml].join("");
        }
        renderCutoffCard();
        if (accessBody) {
            accessBody.innerHTML = accessRows
                .map((row) => {
                const role = String(row.Access ?? "").trim();
                const pillClass = role === "Admin"
                    ? "pill-dark"
                    : role === "HR" || role === "Manager"
                        ? "pill-outline"
                        : "pill-muted";
                return `
            <tr>
              <td title="${escapeHtml(row.Email)}">${escapeHtml(row.Email)}</td>
              <td><span class="pill ${pillClass}">${escapeHtml(role)}</span></td>
              <td class="mono" title="${escapeHtml(row.TimeStamp)}">${escapeHtml(row.TimeStamp)}</td>
              <td>
                <button type="button" class="btn-outline btn-xs" data-access-edit="${escapeHtml(row.Email)}">Edit</button>
                <button type="button" class="btn-outline btn-xs" data-access-remove="${escapeHtml(row.Email)}">Remove</button>
              </td>
            </tr>`;
            })
                .join("");
            bindAccessRowActions();
        }
        applyRolePermissions();
    };
    /**
     * Binds modal-driven Edit and Remove actions on Access rows backed by Google Sheets mutations.
     */
    const bindAccessRowActions = () => {
        document.querySelectorAll("[data-access-edit]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const email = btn.dataset.accessEdit || "";
                const target = accessRows.find((r) => String(r.Email ?? "").trim().toLowerCase() === email.toLowerCase());
                if (!target)
                    return;
                const currentRole = String(target.Access ?? "").trim();
                openModal(`Edit Access · ${target.Email}`, `
            <label class="modal-field">
              <span>Access Role</span>
              <select name="accessRole" required>
                <option value="Admin" ${currentRole === "Admin" ? "selected" : ""}>Admin</option>
                <option value="HR" ${currentRole === "HR" ? "selected" : ""}>HR</option>
                <option value="Finance" ${currentRole === "Finance" ? "selected" : ""}>Finance</option>
              </select>
            </label>
            <label class="modal-field">
              <span>Password (Optional)</span>
              <input type="password" name="password" placeholder="Leave blank to keep existing password" />
            </label>
            <div class="modal-actions">
              <button type="submit" class="btn-primary">Save Changes</button>
            </div>
          `, async (formData) => {
                    const nextRole = String(formData.get("accessRole") || target.Access).trim();
                    const nextPasswordRaw = String(formData.get("password") ?? "").trim();
                    const updatePatch = {
                        Access: nextRole,
                        TimeStamp: normalizeTimestamp(new Date()),
                    };
                    if (nextPasswordRaw) {
                        updatePatch.Password = await hashPasswordSha256(nextPasswordRaw);
                    }
                    setNotice(`Saving access updates for ${target.Email}...`);
                    await PayrollStore.mutateTable({
                        action: "updateRow",
                        table: "Access",
                        keyColumn: "Email",
                        keyValue: target.Email,
                        row: updatePatch,
                        updatedBy: getUpdatedBy(),
                    });
                    accessRows = await PayrollStore.getTable("Access", { forceRefresh: true });
                    renderSettingsAndAccess();
                    setNotice(`Updated access role for ${target.Email} to ${nextRole} in Google Sheets.`);
                });
            });
        });
        document.querySelectorAll("[data-access-remove]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                if (getActiveRole() === "HR")
                    return;
                const email = btn.dataset.accessRemove || "";
                const normalizedTarget = email.trim().toLowerCase();
                const target = accessRows.find((r) => String(r.Email ?? "").trim().toLowerCase() === normalizedTarget);
                if (!target)
                    return;
                const adminCount = accessRows.filter((r) => String(r.Access ?? "").trim() === "Admin").length;
                if (String(target.Access ?? "").trim() === "Admin" && adminCount <= 1) {
                    setNotice("Cannot remove the last remaining Admin account.");
                    return;
                }
                const nextAccessRows = accessRows.filter((r) => String(r.Email ?? "").trim().toLowerCase() !== normalizedTarget);
                btn.disabled = true;
                setNotice(`Revoking access for ${target.Email}...`);
                try {
                    await PayrollStore.mutateTable({
                        action: "replaceTable",
                        table: "Access",
                        rows: nextAccessRows,
                        updatedBy: getUpdatedBy(),
                    });
                    accessRows = await PayrollStore.getTable("Access", { forceRefresh: true });
                    renderSettingsAndAccess();
                    setNotice(`Revoked access for ${target.Email} in Google Sheets.`);
                }
                catch (err) {
                    btn.disabled = false;
                    setNotice(`Failed to revoke access: ${err instanceof Error ? err.message : String(err)}`);
                }
            });
        });
    };
    /**
     * Binds all Stage 1 creation, bulk-assignment, and rate-saving modals to real Google Sheets mutations.
     */
    const bindStage1Actions = () => {
        document.querySelector('[data-action="add-employee"]')?.addEventListener("click", () => {
            const nextId = employees.reduce((max, e) => Math.max(max, Number(e["Employee ID"]) || 1000), 1000) + 1;
            const schedOptions = schedules
                .map((s) => `<option value="${escapeHtml(s["Schedule ID"])}">${escapeHtml(s["Schedule ID"])}</option>`)
                .join("");
            openModal("Add New Employee", `
          <label class="modal-field">
            <span>Employee ID</span>
            <input type="number" name="employeeId" value="${nextId}" required />
          </label>
          <label class="modal-field">
            <span>Full Name (Surname, First Name)</span>
            <input type="text" name="name" placeholder="Dela Cruz, Juan" required />
          </label>
          <label class="modal-field">
            <span>Role Level</span>
            <input type="number" name="role" value="1" min="1" max="10" required />
          </label>
          <label class="modal-field">
            <span>Base Schedule</span>
            <select name="baseSchedule" required>
              ${schedOptions || '<option value="SCHED-REG">SCHED-REG</option>'}
            </select>
          </label>
          <label class="modal-field">
            <span>Initial Basic Daily Rate (₱)</span>
            <input type="number" name="basicRate" step="0.01" value="650" required />
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Save Employee</button>
          </div>
        `, async (formData) => {
                const employeeId = Number(formData.get("employeeId"));
                const name = String(formData.get("name") || "").trim();
                const role = Number(formData.get("role") || 1);
                const baseSchedule = String(formData.get("baseSchedule") || "SCHED-REG").trim();
                const basicRate = Number(formData.get("basicRate") || 0);
                if (!name || !Number.isFinite(employeeId))
                    return;
                if (employees.some((e) => Number(e["Employee ID"]) === employeeId)) {
                    setNotice(`Employee #${employeeId} already exists. Please use a different Employee ID.`);
                    return;
                }
                const updatedBy = getUpdatedBy();
                setNotice(`Saving Employee #${employeeId} to Google Sheets...`);
                await PayrollStore.mutateTable({
                    action: "appendRow",
                    table: "Employees",
                    row: {
                        "Employee ID": employeeId,
                        Name: name,
                        Role: role,
                        Base_Schedule: baseSchedule,
                        Status: "Active",
                    },
                    updatedBy,
                });
                if (basicRate > 0) {
                    await PayrollStore.mutateTable({
                        action: "appendRow",
                        table: "Compensation",
                        row: {
                            "Employee ID": employeeId,
                            Type: "ADD",
                            Description: "Basic Daily Rate",
                            Amount: basicRate,
                            Frequency: "Daily",
                            Effective_Date: normalizeDate(new Date()),
                        },
                        updatedBy,
                    });
                }
                const [freshEmployees, freshCompensation] = await Promise.all([
                    PayrollStore.getTable("Employees", { forceRefresh: true }),
                    PayrollStore.getTable("Compensation", { forceRefresh: true }),
                ]);
                employees = freshEmployees;
                compensation = freshCompensation;
                renderEmployees();
                renderCompensation();
                setNotice(`Saved Employee #${employeeId} (${formatEmployeeName(name)}) to Google Sheets.`);
            });
        });
        document.querySelector('[data-action="new-component"]')?.addEventListener("click", () => {
            openModal("New Pay Component", `
          <label class="modal-field">
            <span>Component Name</span>
            <input type="text" name="componentName" placeholder="Rice Allowance" required />
          </label>
          <label class="modal-field">
            <span>Type</span>
            <select name="type" required>
              <option value="ADD">ADD (Earning / Allowance)</option>
              <option value="DEDUCT">DEDUCT (Deduction)</option>
            </select>
          </label>
          <label class="modal-field">
            <span>Default Frequency</span>
            <select name="frequency" required>
              <option value="Daily">Daily</option>
              <option value="Per Pay Period">Per Pay Period</option>
              <option value="First Cutoff">First Cutoff</option>
              <option value="Second Cutoff">Second Cutoff</option>
              <option value="Monthly">Monthly</option>
              <option value="Once">Once</option>
            </select>
          </label>
          <label class="modal-field">
            <span>Description</span>
            <input type="text" name="description" placeholder="De minimis rice subsidy" />
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Add Component</button>
          </div>
        `, async (formData) => {
                const componentName = String(formData.get("componentName") || "").trim();
                const type = normalizeComponentType(formData.get("type"));
                const frequency = String(formData.get("frequency") || "Per Pay Period").trim();
                const description = String(formData.get("description") || "").trim();
                if (!componentName)
                    return;
                setNotice(`Saving pay component "${componentName}"...`);
                await PayrollStore.mutateTable({
                    action: "appendRow",
                    table: "Pay_Components",
                    row: {
                        Component_Name: componentName,
                        Type: type,
                        Default_Frequency: frequency,
                        Description: description,
                    },
                    updatedBy: getUpdatedBy(),
                });
                components = await PayrollStore.getTable("Pay_Components", { forceRefresh: true });
                renderCompensation();
                setNotice(`Created pay component "${componentName}" (${type}) in Google Sheets.`);
            });
        });
        document.querySelector('[data-action="assign-compensation"]')?.addEventListener("click", () => {
            const empOptions = employees
                .map((e) => `<option value="${escapeHtml(e["Employee ID"])}">${escapeHtml(e["Employee ID"])} · ${escapeHtml(formatEmployeeName(e.Name))}</option>`)
                .join("");
            const compOptions = components
                .map((c) => `<option value="${escapeHtml(c.Component_Name)}">${escapeHtml(c.Component_Name)} (${escapeHtml(normalizeComponentType(c.Type))})</option>`)
                .join("");
            const firstFreq = String(components[0]?.Default_Frequency || "Per Pay Period").trim();
            const today = normalizeDate(new Date());
            openModal("Assign Compensation Item", `
          <label class="modal-field">
            <span>Employee</span>
            <select name="employeeId" required>${empOptions}</select>
          </label>
          <label class="modal-field">
            <span>Pay Component</span>
            <select name="description" id="assignCompSelect" required>${compOptions}</select>
          </label>
          <div class="modal-field">
            <span>Inherited Frequency</span>
            <div class="readonly-frequency-box">
              <span>Auto-inherited from Pay Component</span>
              <span class="pill pill-outline" id="assignCompInheritedFreq">${escapeHtml(firstFreq)}</span>
            </div>
            <input type="hidden" name="frequency" id="assignCompFrequencyHidden" value="${escapeHtml(firstFreq)}" />
          </div>
          <label class="modal-field">
            <span>Amount (₱)</span>
            <input type="number" name="amount" step="0.01" required />
          </label>
          <label class="modal-field">
            <span>Effective Period (From – To)</span>
            <div class="dual-input">
              <input type="date" name="effectiveFrom" value="${today}" required aria-label="Effective From" />
              <input type="date" name="effectiveTo" value="${today}" required aria-label="Effective To" />
            </div>
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Assign Item</button>
          </div>
        `, async (formData) => {
                const employeeId = Number(formData.get("employeeId"));
                const description = String(formData.get("description") || "").trim();
                const amount = Number(formData.get("amount") || 0);
                const matched = components.find((c) => c.Component_Name === description);
                const frequency = String(matched?.Default_Frequency || formData.get("frequency") || "Per Pay Period").trim();
                const effectiveFrom = String(formData.get("effectiveFrom") || today).trim();
                const effectiveTo = String(formData.get("effectiveTo") || effectiveFrom).trim();
                const effectiveDate = `${effectiveFrom} – ${effectiveTo}`;
                const type = normalizeComponentType(matched?.Type || "ADD");
                setNotice(`Assigning ${description} to Employee #${employeeId}...`);
                await PayrollStore.mutateTable({
                    action: "appendRow",
                    table: "Compensation",
                    row: {
                        "Employee ID": employeeId,
                        Type: type,
                        Description: description,
                        Amount: amount,
                        Frequency: frequency,
                        Effective_Date: effectiveDate,
                    },
                    updatedBy: getUpdatedBy(),
                });
                compensation = await PayrollStore.getTable("Compensation", { forceRefresh: true });
                renderCompensation();
                setNotice(`Assigned ${description} (${formatPeso(amount)}) to Employee #${employeeId} in Google Sheets.`);
            });
            const compSelect = document.getElementById("assignCompSelect");
            const freqBadge = document.getElementById("assignCompInheritedFreq");
            const freqHidden = document.getElementById("assignCompFrequencyHidden");
            compSelect?.addEventListener("change", () => {
                const matched = components.find((c) => c.Component_Name === compSelect.value);
                const freq = String(matched?.Default_Frequency || "Per Pay Period").trim();
                if (freqBadge)
                    freqBadge.textContent = freq;
                if (freqHidden)
                    freqHidden.value = freq;
            });
        });
        document.querySelector('[data-action="bulk-assign"]')?.addEventListener("click", () => {
            const compOptions = components
                .map((c) => `<option value="${escapeHtml(c.Component_Name)}">${escapeHtml(c.Component_Name)} (${escapeHtml(normalizeComponentType(c.Type))})</option>`)
                .join("");
            const activeChecks = employees
                .filter((e) => String(e.Status ?? "").trim() === "Active")
                .map((e) => `
            <label class="checkbox-row">
              <input type="checkbox" name="empIds" value="${escapeHtml(e["Employee ID"])}" checked />
              <span>${escapeHtml(e["Employee ID"])} · ${escapeHtml(formatEmployeeName(e.Name))}</span>
            </label>
          `)
                .join("");
            openModal("Bulk Assign Pay Component", `
          <label class="modal-field">
            <span>Pay Component</span>
            <select name="description" required>${compOptions}</select>
          </label>
          <label class="modal-field">
            <span>Amount (₱)</span>
            <input type="number" name="amount" step="0.01" required />
          </label>
          <label class="modal-field">
            <span>Frequency</span>
            <select name="frequency" required>
              <option value="Per Pay Period">Per Pay Period</option>
              <option value="Daily">Daily</option>
              <option value="First Cutoff">First Cutoff</option>
              <option value="Second Cutoff">Second Cutoff</option>
              <option value="Monthly">Monthly</option>
            </select>
          </label>
          <div class="modal-field">
            <span>Target Active Employees</span>
            <div class="checkbox-list">${activeChecks}</div>
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Assign to Selected</button>
          </div>
        `, async (formData) => {
                const description = String(formData.get("description") || "").trim();
                const amount = Number(formData.get("amount") || 0);
                const frequency = String(formData.get("frequency") || "Per Pay Period").trim();
                const selectedIds = formData.getAll("empIds").map((v) => Number(v));
                if (selectedIds.length === 0)
                    return;
                const matched = components.find((c) => c.Component_Name === description);
                const type = normalizeComponentType(matched?.Type || "ADD");
                const today = normalizeDate(new Date());
                const updatedBy = getUpdatedBy();
                for (let i = 0; i < selectedIds.length; i++) {
                    setNotice(`Bulk-assigning ${description} (${i + 1}/${selectedIds.length})...`);
                    await PayrollStore.mutateTable({
                        action: "appendRow",
                        table: "Compensation",
                        row: {
                            "Employee ID": selectedIds[i],
                            Type: type,
                            Description: description,
                            Amount: amount,
                            Frequency: frequency,
                            Effective_Date: today,
                        },
                        updatedBy,
                    });
                }
                compensation = await PayrollStore.getTable("Compensation", { forceRefresh: true });
                renderCompensation();
                setNotice(`Bulk-assigned ${description} (${formatPeso(amount)}) to ${selectedIds.length} employees in Google Sheets.`);
            });
        });
        document.querySelector('[data-action="add-schedule-template"]')?.addEventListener("click", () => {
            openModal("Add Shift Template", `
          <label class="modal-field">
            <span>Schedule ID</span>
            <input type="text" name="scheduleId" placeholder="SCHED-MID" required />
          </label>
          <label class="modal-field">
            <span>Monday – Friday Window</span>
            <input type="text" name="weekdayWindow" value="09:00 - 18:00" required />
          </label>
          <label class="modal-field">
            <span>Saturday Window (or Rest Day)</span>
            <input type="text" name="saturdayWindow" value="Rest Day" />
          </label>
          <label class="modal-field">
            <span>Sunday Window (or Rest Day)</span>
            <input type="text" name="sundayWindow" value="Rest Day" />
          </label>
          <label class="modal-field">
            <span>Grace Period (minutes)</span>
            <input type="number" name="gracePeriod" value="15" min="0" max="60" required />
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Save Template</button>
          </div>
        `, async (formData) => {
                const scheduleId = String(formData.get("scheduleId") || "").trim();
                const weekday = String(formData.get("weekdayWindow") || "08:00 - 17:00").trim();
                const saturday = String(formData.get("saturdayWindow") || "Rest Day").trim();
                const sunday = String(formData.get("sundayWindow") || "Rest Day").trim();
                const grace = Number(formData.get("gracePeriod") || 0);
                if (!scheduleId)
                    return;
                if (schedules.some((s) => String(s["Schedule ID"] ?? "").trim().toLowerCase() === scheduleId.toLowerCase())) {
                    setNotice(`Shift template "${scheduleId}" already exists.`);
                    return;
                }
                setNotice(`Saving shift template ${scheduleId}...`);
                await PayrollStore.mutateTable({
                    action: "appendRow",
                    table: "Schedules",
                    row: {
                        "Schedule ID": scheduleId,
                        Monday: weekday,
                        Tuesday: weekday,
                        Wednesday: weekday,
                        Thursday: weekday,
                        Friday: weekday,
                        Saturday: saturday,
                        Sunday: sunday,
                        "Grace Period": grace,
                    },
                    updatedBy: getUpdatedBy(),
                });
                schedules = await PayrollStore.getTable("Schedules", { forceRefresh: true });
                renderSchedules();
                setNotice(`Added shift template ${scheduleId} (${weekday}, ${grace}m grace) to Google Sheets.`);
            });
        });
        document.querySelectorAll('[data-action="add-schedule-override"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const defaultMode = btn.dataset.overrideMode === "BREAK" ? "BREAK" : "SCHEDULE";
                const empOptions = employees
                    .map((e) => `<option value="${escapeHtml(e["Employee ID"])}">${escapeHtml(e["Employee ID"])} · ${escapeHtml(formatEmployeeName(e.Name))}</option>`)
                    .join("");
                const schedOptions = schedules
                    .map((s) => `<option value="${escapeHtml(s["Schedule ID"])}">${escapeHtml(s["Schedule ID"])}</option>`)
                    .join("");
                const today = normalizeDate(new Date());
                openModal(defaultMode === "BREAK" ? "Add Custom Break" : "Add Schedule Override", `
            <label class="modal-field">
              <span>Rule Type</span>
              <select name="ruleType" required>
                <option value="SCHEDULE" ${defaultMode === "SCHEDULE" ? "selected" : ""}>Schedule Override (Schedule_History)</option>
                <option value="BREAK" ${defaultMode === "BREAK" ? "selected" : ""}>Custom Break Allowance (Custom_Breaks)</option>
              </select>
            </label>
          <label class="modal-field">
            <span>Employee</span>
            <select name="employeeId" required>${empOptions}</select>
          </label>
          <label class="modal-field">
            <span>Schedule ID (if Schedule Override)</span>
            <select name="scheduleId">${schedOptions}</select>
          </label>
          <label class="modal-field">
            <span>Break 1 / Break 2 Mins (if Custom Break)</span>
            <div class="dual-input">
              <input type="number" name="break1" value="60" min="0" />
              <input type="number" name="break2" value="15" min="0" />
            </div>
          </label>
          <label class="modal-field">
            <span>Effective From / To</span>
            <div class="dual-input">
              <input type="date" name="effectiveFrom" value="${today}" required />
              <input type="date" name="effectiveTo" value="${today}" required />
            </div>
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Save Rule</button>
          </div>
        `, async (formData) => {
                    const ruleType = String(formData.get("ruleType") || "SCHEDULE");
                    const employeeId = Number(formData.get("employeeId"));
                    const effectiveFrom = String(formData.get("effectiveFrom") || today);
                    const effectiveTo = String(formData.get("effectiveTo") || today);
                    const updatedBy = getUpdatedBy();
                    if (ruleType === "BREAK") {
                        const break1 = Number(formData.get("break1") || 60);
                        const break2 = Number(formData.get("break2") || 15);
                        setNotice(`Saving custom break rule for Employee #${employeeId}...`);
                        await PayrollStore.mutateTable({
                            action: "appendRow",
                            table: "Custom_Breaks",
                            row: {
                                "Employee ID": employeeId,
                                "Break 1 Mins": break1,
                                "Break 2 Mins": break2,
                                Effective_From: effectiveFrom,
                                Effective_To: effectiveTo,
                            },
                            updatedBy,
                        });
                        customBreaks = await PayrollStore.getTable("Custom_Breaks", { forceRefresh: true });
                    }
                    else {
                        const scheduleId = String(formData.get("scheduleId") || "").trim();
                        setNotice(`Saving schedule override for Employee #${employeeId}...`);
                        await PayrollStore.mutateTable({
                            action: "appendRow",
                            table: "Schedule_History",
                            row: {
                                "Employee ID": employeeId,
                                "Schedule ID": scheduleId,
                                Effective_From: effectiveFrom,
                                Effective_To: effectiveTo,
                            },
                            updatedBy,
                        });
                        scheduleHistory = await PayrollStore.getTable("Schedule_History", {
                            forceRefresh: true,
                        });
                    }
                    renderSchedules();
                    setNotice(`Saved ${ruleType === "BREAK" ? "custom break" : "schedule override"} for Employee #${employeeId} to Google Sheets.`);
                });
            });
        });
        const openHolidayModal = (existing) => {
            const isEdit = Boolean(existing);
            const initialDate = existing ? normalizeDate(existing.Date) : normalizeDate(new Date());
            const initialName = existing ? String(existing["Holiday Name"] ?? "") : "";
            const initialType = existing ? String(existing.Type ?? "Regular").trim() : "Regular";
            const initialRule = existing && String(existing.Rule ?? "").trim()
                ? String(existing.Rule).trim()
                : "Additional Compensation";
            openModal(isEdit ? "Edit Holiday" : "Add Holiday", `
          <label class="modal-field">
            <span>Date</span>
            <input type="date" name="date" value="${escapeHtml(initialDate)}" required />
          </label>
          <label class="modal-field">
            <span>Holiday Name</span>
            <input type="text" name="holidayName" value="${escapeHtml(initialName)}" placeholder="Special Non-Working Holiday" required />
          </label>
          <label class="modal-field">
            <span>Holiday Type</span>
            <select name="type" required>
              <option value="Regular" ${initialType === "Regular" ? "selected" : ""}>Regular (+100%)</option>
              <option value="Special" ${initialType === "Special" ? "selected" : ""}>Special (+30%)</option>
            </select>
          </label>
          <label class="modal-field">
            <span>Holiday Rule</span>
            <select name="rule" required>
              <option value="Additional Compensation" ${initialRule === "Additional Compensation" ? "selected" : ""}>Additional Compensation</option>
              <option value="Early Dismissal (3:30 PM Out)" ${initialRule === "Early Dismissal (3:30 PM Out)" ? "selected" : ""}>Early Dismissal (3:30 PM Out)</option>
            </select>
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">${isEdit ? "Update Holiday" : "Save Holiday"}</button>
          </div>
        `, async (formData) => {
                const date = String(formData.get("date") || "").trim();
                const holidayName = String(formData.get("holidayName") || "").trim();
                const type = String(formData.get("type") || "Regular").trim();
                const rule = String(formData.get("rule") || "Additional Compensation").trim();
                if (!date || !holidayName)
                    return;
                setNotice(`${isEdit ? "Updating" : "Saving"} holiday "${holidayName}"...`);
                if (isEdit && existing) {
                    await PayrollStore.mutateTable({
                        action: "updateRow",
                        table: "Holidays",
                        keyColumn: "Holiday Name",
                        keyValue: existing["Holiday Name"],
                        row: {
                            Date: date,
                            "Holiday Name": holidayName,
                            Type: type,
                            Rule: rule,
                        },
                        updatedBy: getUpdatedBy(),
                    });
                }
                else {
                    await PayrollStore.mutateTable({
                        action: "appendRow",
                        table: "Holidays",
                        row: {
                            Date: date,
                            "Holiday Name": holidayName,
                            Type: type,
                            Rule: rule,
                        },
                        updatedBy: getUpdatedBy(),
                    });
                }
                holidays = await PayrollStore.getTable("Holidays", { forceRefresh: true });
                renderSettingsAndAccess();
                setNotice(`${isEdit ? "Updated" : "Saved"} ${type} holiday "${holidayName}" (${date} · ${rule}) to Google Sheets.`);
            });
        };
        document.querySelector('[data-action="add-holiday"]')?.addEventListener("click", () => {
            openHolidayModal();
        });
        document.getElementById("settingsTableBody")?.addEventListener("click", (event) => {
            const btn = event.target?.closest("[data-edit-holiday]");
            if (!btn || getActiveRole() === "HR")
                return;
            const idx = Number(btn.dataset.editHoliday);
            if (Number.isInteger(idx) && holidays[idx]) {
                openHolidayModal(holidays[idx]);
            }
        });
        ["cutoff1Start", "cutoff1End", "cutoff2Start", "cutoff2End"].forEach((id) => {
            document.getElementById(id)?.addEventListener("change", () => {
                updateCutoffPreviewAndValidation();
            });
        });
        const applyCutoffPreset = (c1s, c1e, c2s, c2e) => {
            const c1StartEl = document.getElementById("cutoff1Start");
            const c1EndEl = document.getElementById("cutoff1End");
            const c2StartEl = document.getElementById("cutoff2Start");
            const c2EndEl = document.getElementById("cutoff2End");
            if (c1StartEl)
                c1StartEl.value = String(c1s);
            if (c1EndEl)
                c1EndEl.value = String(c1e);
            if (c2StartEl)
                c2StartEl.value = String(c2s);
            if (c2EndEl)
                c2EndEl.value = String(c2e);
            updateCutoffPreviewAndValidation();
        };
        document.querySelectorAll("[data-cutoff-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
                if (getActiveRole() === "HR")
                    return;
                const parts = (btn.dataset.cutoffPreset || "").split("-").map(Number);
                if (parts.length === 4) {
                    applyCutoffPreset(parts[0], parts[1], parts[2], parts[3]);
                }
            });
        });
        document.getElementById("btnResetCutoffs")?.addEventListener("click", () => {
            if (getActiveRole() === "HR")
                return;
            applyCutoffPreset(DEFAULT_CUTOFF_CONFIG.c1Start, DEFAULT_CUTOFF_CONFIG.c1End, DEFAULT_CUTOFF_CONFIG.c2Start, DEFAULT_CUTOFF_CONFIG.c2End);
        });
        document.getElementById("btnSaveCutoffs")?.addEventListener("click", async () => {
            if (getActiveRole() === "HR")
                return;
            const c1Start = Number(document.getElementById("cutoff1Start")?.value);
            const c1End = Number(document.getElementById("cutoff1End")?.value);
            const c2Start = Number(document.getElementById("cutoff2Start")?.value);
            const c2End = Number(document.getElementById("cutoff2End")?.value);
            const errMsg = validateCutoffValues(c1Start, c1End, c2Start, c2End);
            if (errMsg) {
                updateCutoffPreviewAndValidation({ text: errMsg, kind: "error" });
                return;
            }
            const saveBtn = document.getElementById("btnSaveCutoffs");
            if (saveBtn)
                saveBtn.disabled = true;
            const updatedBy = getUpdatedBy();
            const cutoffEntries = [
                { param: "Cutoff_1_Start", value: c1Start },
                { param: "Cutoff_1_End", value: c1End },
                { param: "Cutoff_2_Start", value: c2Start },
                { param: "Cutoff_2_End", value: c2End },
            ];
            try {
                for (let i = 0; i < cutoffEntries.length; i++) {
                    const item = cutoffEntries[i];
                    const existsInSheet = settings.some((s) => String(s.Parameter ?? "").trim() === item.param);
                    setNotice(`Saving ${item.param} (${i + 1}/4)...`);
                    if (existsInSheet) {
                        await PayrollStore.mutateTable({
                            action: "updateRow",
                            table: "Settings",
                            keyColumn: "Parameter",
                            keyValue: item.param,
                            row: { Value: item.value },
                            updatedBy,
                        });
                    }
                    else {
                        await PayrollStore.mutateTable({
                            action: "appendRow",
                            table: "Settings",
                            row: { Parameter: item.param, Value: item.value },
                            updatedBy,
                        });
                    }
                }
                settings = await PayrollStore.getTable("Settings", { forceRefresh: true });
                setCachedCutoffConfig(settings);
                renderSettingsAndAccess();
                updateCutoffPreviewAndValidation({ text: "Saved — cutoffs updated", kind: "success" });
                setNotice("Saved — cutoffs updated in Google Sheets.");
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                updateCutoffPreviewAndValidation({ text: `Failed to save: ${msg}`, kind: "error" });
                setNotice(`Failed to save cutoffs: ${msg}`);
            }
            finally {
                const isHr = getActiveRole() === "HR";
                const err = validateCutoffValues(c1Start, c1End, c2Start, c2End);
                if (saveBtn)
                    saveBtn.disabled = isHr || Boolean(err);
            }
        });
        document.querySelector('[data-action="save-settings"]')?.addEventListener("click", async () => {
            if (getActiveRole() === "HR")
                return;
            const saveBtn = document.querySelector('[data-action="save-settings"]');
            const inputs = document.querySelectorAll("[data-setting-param]");
            const updates = [];
            inputs.forEach((input) => {
                const param = input.dataset.settingParam || "";
                const num = Number(input.value);
                if (param && input.value.trim() !== "" && Number.isFinite(num)) {
                    const existing = settings.find((s) => s.Parameter === param);
                    if (!existing || Number(existing.Value) !== num) {
                        updates.push({ param, value: num });
                    }
                }
            });
            if (updates.length === 0) {
                setNotice("No settings changes detected.");
                return;
            }
            if (saveBtn)
                saveBtn.disabled = true;
            const updatedBy = getUpdatedBy();
            try {
                for (let i = 0; i < updates.length; i++) {
                    const item = updates[i];
                    const existsInSheet = settings.some((s) => String(s.Parameter ?? "").trim() === item.param);
                    setNotice(`Saving setting ${item.param} (${i + 1}/${updates.length})...`);
                    if (existsInSheet) {
                        await PayrollStore.mutateTable({
                            action: "updateRow",
                            table: "Settings",
                            keyColumn: "Parameter",
                            keyValue: item.param,
                            row: { Value: item.value },
                            updatedBy,
                        });
                    }
                    else {
                        await PayrollStore.mutateTable({
                            action: "appendRow",
                            table: "Settings",
                            row: { Parameter: item.param, Value: item.value },
                            updatedBy,
                        });
                    }
                }
                settings = await PayrollStore.getTable("Settings", { forceRefresh: true });
                setCachedCutoffConfig(settings);
                renderSettingsAndAccess();
                setNotice(`Saved ${updates.length} updated setting(s) to Google Sheets.`);
            }
            catch (err) {
                setNotice(`Failed to save settings: ${err instanceof Error ? err.message : String(err)}`);
            }
            finally {
                if (saveBtn)
                    saveBtn.disabled = getActiveRole() === "HR";
            }
        });
        document.getElementById("btnGrantAccess")?.addEventListener("click", () => {
            openModal("Grant System Access", `
          <label class="modal-field">
            <span>Authorized Email</span>
            <input type="email" name="email" placeholder="officer@ejdalanon.com" required />
          </label>
          <label class="modal-field">
            <span>Access Role</span>
            <select name="role" required>
              <option value="Admin">Admin</option>
              <option value="HR" selected>HR</option>
              <option value="Finance">Finance</option>
            </select>
          </label>
          <label class="modal-field">
            <span>Initial Password (Optional)</span>
            <input type="password" name="password" placeholder="Leave blank to let user set on first login" />
          </label>
          <div class="modal-actions">
            <button type="submit" class="btn-primary">Grant Access</button>
          </div>
        `, async (formData) => {
                const email = String(formData.get("email") || "").trim();
                const role = String(formData.get("role") || "HR").trim();
                const passwordRaw = String(formData.get("password") || "").trim();
                if (!email)
                    return;
                if (accessRows.some((r) => String(r.Email ?? "").trim().toLowerCase() === email.toLowerCase())) {
                    setNotice(`Access for ${email} already exists.`);
                    return;
                }
                const password = passwordRaw ? await hashPasswordSha256(passwordRaw) : "";
                setNotice(`Granting ${role} access to ${email}...`);
                await PayrollStore.mutateTable({
                    action: "appendRow",
                    table: "Access",
                    row: {
                        TimeStamp: normalizeTimestamp(new Date()),
                        Access: role,
                        Email: email,
                        "Employee ID": "",
                        Password: password,
                    },
                    updatedBy: getUpdatedBy(),
                });
                accessRows = await PayrollStore.getTable("Access", { forceRefresh: true });
                renderSettingsAndAccess();
                setNotice(`Granted ${role} access to ${email} in Google Sheets.`);
            });
        });
    };
    /**
     * Loads all Stage 1 Master Data sheets directly via PayrollStore.
     */
    const loadAllStage1Tables = async (forceRefresh = false) => {
        setNotice("Loading Stage 1 Master Data...");
        // Access is loaded via the session-guarded, password-stripped safe endpoint.
        // When unauthorized/unavailable it resolves to [] silently (no failure banner).
        const accessPromise = (async () => {
            const rows = await fetchAccessTableSafe();
            return (rows ?? []);
        })();
        const settled = await Promise.allSettled([
            PayrollStore.getTable("Employees", { forceRefresh }),
            PayrollStore.getTable("Pay_Components", { forceRefresh }),
            PayrollStore.getTable("Compensation", { forceRefresh }),
            PayrollStore.getTable("Schedules", { forceRefresh }),
            PayrollStore.getTable("Schedule_History", { forceRefresh }),
            PayrollStore.getTable("Custom_Breaks", { forceRefresh }),
            PayrollStore.getTable("Settings", { forceRefresh }),
            PayrollStore.getTable("Holidays", { forceRefresh }),
            accessPromise,
        ]);
        const tableLabels = [
            "Employees",
            "Pay_Components",
            "Compensation",
            "Schedules",
            "Schedule_History",
            "Custom_Breaks",
            "Settings",
            "Holidays",
            "Access",
        ];
        const failedTables = tableLabels.filter((_, i) => settled[i].status === "rejected");
        const settledValue = (result, fallback) => result.status === "fulfilled" ? result.value : fallback;
        employees = settledValue(settled[0], []);
        components = settledValue(settled[1], []);
        compensation = settledValue(settled[2], []);
        schedules = settledValue(settled[3], []);
        scheduleHistory = settledValue(settled[4], []);
        customBreaks = settledValue(settled[5], []);
        settings = settledValue(settled[6], []);
        holidays = settledValue(settled[7], []);
        accessRows = settledValue(settled[8], []);
        renderEmployees();
        renderCompensation();
        renderSchedules();
        renderSettingsAndAccess();
        setNotice(`Loaded ${employees.length} employees, ${compensation.length} compensation items, and ${accessRows.length} access records.${failedTables.length > 0 ? ` Some tables failed to load: ${failedTables.join(", ")}.` : ""}`);
    };
    /**
     * Wires tab switching between Stage 1 Master Data panels.
     */
    const setupTabs = () => {
        const tabButtons = document.querySelectorAll(".tab-btn[data-tab]");
        const panels = document.querySelectorAll("[data-tab-panel]");
        tabButtons.forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.dataset.tab;
                tabButtons.forEach((b) => {
                    const isMatch = b.dataset.tab === target;
                    b.classList.toggle("active", isMatch);
                    b.setAttribute("aria-selected", String(isMatch));
                });
                panels.forEach((panel) => {
                    panel.hidden = panel.dataset.tabPanel !== target;
                });
            });
        });
        const subtabButtons = document.querySelectorAll(".subtab-btn[data-subtab]");
        const subtabPanels = document.querySelectorAll("[data-subtab-panel]");
        subtabButtons.forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.dataset.subtab;
                subtabButtons.forEach((b) => {
                    const isMatch = b.dataset.subtab === target;
                    b.classList.toggle("active", isMatch);
                    b.setAttribute("aria-selected", String(isMatch));
                });
                subtabPanels.forEach((panel) => {
                    panel.hidden = panel.dataset.subtabPanel !== target;
                });
            });
        });
    };
    document.getElementById("btnSyncMaster")?.addEventListener("click", () => {
        void loadAllStage1Tables(true);
    });
    empSearch?.addEventListener("input", renderEmployees);
    empStatusFilter?.addEventListener("change", renderEmployees);
    compEmpFilter?.addEventListener("change", renderCompensation);
    setupTabs();
    bindStage1Actions();
    await loadAllStage1Tables(false);
}
requireAuth();
void initMasterData();
initTheme();
