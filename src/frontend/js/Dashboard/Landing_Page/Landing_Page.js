import { PayrollStore } from "../../shared/store.js";
import { requireAuth } from "../../shared/auth.js";
import { computePayrollEngine, computeCutoffTotals, getCutoffRange, getCutoffLabel, getCutoffKey, getCurrentCutoffKey, normalizeDate, } from "../../shared/payrollEngine.js";
import { bindSortableHeaders, sortRows } from "../../shared/tableSort.js";
import { initTheme } from "../../shared/theme.js";
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
const php = (n) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let statEmployees = null;
let statEmployeesMeta = null;
let statAuditFlags = null;
let statEarnings = null;
let statNetPay = null;
let breakdownList = null;
let enginePeriodLabel = null;
let cycleSummaryText = null;
let cycleSteps = null;
let dashboardRoleBadge = null;
let historySortKey = "key";
let historySortDir = "desc";
let explicitCutoff = "";
let employees = [];
let timeEntries = [];
let disputes = [];
let compensation = [];
let settings = [];
let overtime = [];
let holidays = [];
let templates = [];
let scheduleHistory = [];
let customBreaks = [];
let generated = [];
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
 * Derives sorted cutoff keys from loaded time entries and current month boundaries.
 */
function getAvailableCutoffs(entries) {
    const cutoffSet = new Set();
    for (const t of entries) {
        const key = getCutoffKey(normalizeDate(t["Time Entry"]));
        if (key)
            cutoffSet.add(key);
    }
    const now = new Date();
    const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    cutoffSet.add(`${curMonth}-01`);
    cutoffSet.add(`${curMonth}-16`);
    return Array.from(cutoffSet).sort().reverse();
}
/**
 * Aggregates the payroll engine across active employees for one cutoff.
 */
function computeForCutoff(key) {
    const activeEmployees = employees.filter((e) => String(e.Status ?? "").trim() === "Active");
    const range = getCutoffRange(key);
    const input = {
        employees: activeEmployees,
        compensation,
        settings,
        overtime,
        timeEntries,
        disputes,
        templates,
        history: scheduleHistory,
        breaks: customBreaks,
        holidays,
        cutoffKey: key,
        cutoffStart: range.start,
        cutoffEnd: range.end,
    };
    const rows = computePayrollEngine(input);
    const totals = computeCutoffTotals(rows);
    const flags = rows.filter((r) => r.dtrMinuteDeduction > 0).length;
    return {
        flags,
        gross: totals.gross,
        net: totals.net,
        basic: totals.basic,
        holiday: totals.holiday,
        ot: totals.ot,
        allowances: totals.allowances,
        late: totals.late,
        statutory: totals.statutory,
        otherDeductions: totals.otherDeductions,
        daysPresent: totals.daysPresent,
    };
}
/**
 * Renders the computation breakdown with semantic monochrome progress bars.
 */
function renderBreakdown(res) {
    if (!breakdownList)
        return;
    const items = [
        { label: "Gross Basic Pay", value: res.basic, isDeduction: false },
        { label: "Holiday Premiums", value: res.holiday, isDeduction: false },
        { label: "Approved Overtime", value: res.ot, isDeduction: false },
        { label: "Allowances & Additions", value: res.allowances, isDeduction: false },
        { label: "Late / UT / Overbreak Deductions", value: res.late, isDeduction: true },
        { label: "Statutory Deductions (SSS, PhilHealth, Pag-IBIG)", value: res.statutory, isDeduction: true },
        { label: "Other Deductions", value: res.otherDeductions, isDeduction: true },
        { label: "Estimated Net Pay", value: res.net, isDeduction: false },
    ];
    const maxValue = Math.max(...items.map((it) => it.value), 1);
    breakdownList.innerHTML = items
        .map((it) => {
        const width = it.value > 0 ? Math.max(4, Math.round((it.value / maxValue) * 100)) : 0;
        const fillClass = it.isDeduction ? "bar-fill deduction" : "bar-fill";
        return `
      <div class="breakdown-row">
        <div class="breakdown-top">
          <span class="breakdown-name">${it.label}</span>
          <span class="breakdown-amount">${php(it.value)}</span>
        </div>
        <div class="bar-track"><div class="${fillClass}" style="width:${width}%"></div></div>
      </div>`;
    })
        .join("");
}
/**
 * Parses Generated_Payroll rows into exact locked cutoff keys with locked net pay when recorded.
 */
function sheetLockedRunMap() {
    const map = new Map();
    const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    for (const g of generated) {
        const netValue = Number(g.NetPay);
        const netPay = Number.isFinite(netValue) && g.NetPay !== "" && g.NetPay != null ? netValue : null;
        const texts = [String(g.SSID ?? ""), String(g.Period ?? "")];
        for (const text of texts) {
            let key = "";
            const iso = text.match(/(\d{4}-\d{2}-(01|16))/);
            const compact = text.match(/(\d{4})(\d{2})(01|16)/);
            const label = text.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*?(\d{4})/);
            if (iso) {
                key = iso[1];
            }
            else if (compact) {
                key = `${compact[1]}-${compact[2]}-${compact[3]}`;
            }
            else if (label) {
                const monthIndex = monthNames.indexOf(label[1].toLowerCase());
                if (monthIndex >= 0) {
                    key = `${label[3]}-${String(monthIndex + 1).padStart(2, "0")}-${Number(label[2]) <= 15 ? "01" : "16"}`;
                }
            }
            if (key && (!map.has(key) || map.get(key) == null)) {
                map.set(key, netPay);
            }
        }
    }
    return map;
}
/**
 * Resolves locked status for one cutoff from live Generated_Payroll sheet rows.
 */
function getLockedInfo(key) {
    const sheetRuns = sheetLockedRunMap();
    if (sheetRuns.has(key)) {
        const netPay = sheetRuns.get(key);
        return { locked: true, netPay: netPay == null ? undefined : netPay };
    }
    const month = key.slice(0, 7);
    if (generated.some((g) => normalizeDate(g.TimeStamp).slice(0, 7) === month)) {
        return { locked: true };
    }
    return { locked: false };
}
/**
 * Highlights the payroll cycle step matching the selected cutoff's stage.
 */
function syncCycleSteps(locked, flags) {
    if (!cycleSteps)
        return;
    const currentStep = locked ? 5 : flags > 0 ? 3 : 4;
    cycleSteps.querySelectorAll(".cycle-step").forEach((el) => {
        const step = Number(el.dataset.step || "0");
        el.classList.toggle("done", step < currentStep);
        el.classList.toggle("current", step === currentStep);
    });
}
/**
 * Renders the sortable Cut-off Audit & Run Status table from live Google Sheets data.
 */
function renderAuditTable(cutoffs) {
    const tbody = document.getElementById("cutoffHistoryBody");
    const table = document.getElementById("cutoffHistoryTable");
    if (!tbody)
        return;
    const rows = cutoffs.map((c) => {
        const res = computeForCutoff(c);
        const lockedInfo = getLockedInfo(c);
        const locked = lockedInfo.locked;
        const stage = locked ? "LOCKED" : res.flags > 0 ? "DTR AUDIT" : "DRAFT";
        const net = lockedInfo.netPay ?? res.net;
        return {
            key: c,
            label: getCutoffLabel(c),
            flags: res.flags,
            net,
            stage,
            locked,
        };
    });
    const sortType = historySortKey === "flags" || historySortKey === "net"
        ? "number"
        : historySortKey === "key"
            ? "date"
            : "string";
    const sorted = sortRows(rows, historySortKey, historySortDir, sortType);
    tbody.innerHTML = sorted
        .map((row) => {
        const badge = row.locked
            ? '<span class="status-pill status-done">LOCKED</span>'
            : `<span class="status-pill">${row.stage}</span>`;
        return `<tr><td>${row.label}</td><td>${row.flags} Flags</td><td>${php(row.net)}</td><td>${badge}</td></tr>`;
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
            historySortKey = key;
            historySortDir = dir;
            renderAuditTable(getAvailableCutoffs(timeEntries));
        });
    }
}
/**
 * Updates the role indicator badge when FINANCE or HR is toggled.
 */
function syncRoleBanner() {
    const role = getActiveRole();
    if (dashboardRoleBadge) {
        dashboardRoleBadge.textContent = role;
    }
}
/**
 * Recomputes and renders every dashboard panel for the selected cutoff.
 */
function updateAll(key) {
    const activeEmployees = employees.filter((e) => String(e.Status ?? "").trim() === "Active");
    const cutoffs = getAvailableCutoffs(timeEntries);
    const res = computeForCutoff(key);
    if (statEmployees)
        statEmployees.textContent = String(activeEmployees.length);
    if (statEmployeesMeta)
        statEmployeesMeta.textContent = `${employees.length} total roster`;
    if (statAuditFlags)
        statAuditFlags.textContent = String(res.flags);
    if (statEarnings)
        statEarnings.textContent = php(res.gross);
    if (statNetPay)
        statNetPay.textContent = php(res.net);
    if (enginePeriodLabel)
        enginePeriodLabel.textContent = getCutoffLabel(key);
    if (cycleSummaryText) {
        cycleSummaryText.textContent = `Payroll cycle overview for ${getCutoffLabel(key)} — ${res.daysPresent} employee-days present.`;
    }
    syncCycleSteps(getLockedInfo(key).locked, res.flags);
    syncRoleBanner();
    renderBreakdown(res);
    renderAuditTable(cutoffs);
}
/**
 * Populates the header period selector with data-derived cutoffs and syncs selection across pages.
 */
function syncCutoffSelect(honorExplicit = false) {
    const cutoffs = getAvailableCutoffs(timeEntries);
    const cutoffSelect = document.getElementById("periodSelect");
    if (!cutoffSelect)
        return;
    const isValidKey = (value) => /^\d{4}-\d{2}-(01|16)$/.test(value);
    const explicit = honorExplicit && isValidKey(explicitCutoff) ? explicitCutoff : "";
    const optionKeys = explicit && !cutoffs.includes(explicit) ? [explicit, ...cutoffs] : cutoffs;
    let savedPeriod = "";
    try {
        savedPeriod = sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
    }
    catch {
        savedPeriod = "";
    }
    const current = explicit ||
        (savedPeriod && cutoffs.includes(savedPeriod) ? savedPeriod : "") ||
        (cutoffSelect.value && optionKeys.includes(cutoffSelect.value) ? cutoffSelect.value : "") ||
        optionKeys[0] ||
        "";
    cutoffSelect.innerHTML = optionKeys
        .map((c) => `<option value="${c}">${getCutoffLabel(c)}</option>`)
        .join("");
    cutoffSelect.value = current;
    if (current) {
        try {
            sessionStorage.setItem(PERIOD_STORAGE_KEY, current);
        }
        catch {
            /* ignore */
        }
    }
    if (cutoffSelect.dataset.cutoffBound !== "true") {
        cutoffSelect.dataset.cutoffBound = "true";
        cutoffSelect.addEventListener("change", () => {
            explicitCutoff = cutoffSelect.value;
            try {
                sessionStorage.setItem(PERIOD_STORAGE_KEY, cutoffSelect.value);
            }
            catch {
                /* ignore */
            }
            updateAll(cutoffSelect.value);
        });
    }
}
/**
 * Initializes the Payroll Dashboard backed directly by live Google Sheets tables.
 */
async function initLandingPage() {
    statEmployees = document.getElementById("statEmployees");
    statEmployeesMeta = document.getElementById("statEmployeesMeta");
    statAuditFlags = document.getElementById("statAuditFlags");
    statEarnings = document.getElementById("statEarnings");
    statNetPay = document.getElementById("statNetPay");
    const navNotice = document.getElementById("navNotice");
    breakdownList = document.getElementById("breakdownList");
    enginePeriodLabel = document.getElementById("enginePeriodLabel");
    cycleSummaryText = document.getElementById("cycleSummaryText");
    cycleSteps = document.getElementById("cycleSteps");
    dashboardRoleBadge = document.getElementById("dashboardRoleBadge");
    historySortKey = "key";
    historySortDir = "desc";
    explicitCutoff = "";
    const setNotice = (message) => {
        if (navNotice)
            navNotice.textContent = message;
    };
    setNotice("Loading dashboard data...");
    employees = [];
    timeEntries = [];
    disputes = [];
    compensation = [];
    settings = [];
    overtime = [];
    holidays = [];
    templates = [];
    scheduleHistory = [];
    customBreaks = [];
    generated = [];
    const refreshDashboard = () => {
        const cutoffSelect = document.getElementById("periodSelect");
        const activeKey = cutoffSelect?.value || getAvailableCutoffs(timeEntries)[0] || getCurrentCutoffKey();
        updateAll(activeKey);
    };
    const settled = await Promise.allSettled([
        PayrollStore.getTable("Employees", {
            onRevalidated: (f) => {
                employees = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Time_Entries", {
            onRevalidated: (f) => {
                timeEntries = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("TimeEntry_Dispute", {
            onRevalidated: (f) => {
                disputes = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Compensation", {
            onRevalidated: (f) => {
                compensation = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Settings", {
            onRevalidated: (f) => {
                settings = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Overtime", {
            onRevalidated: (f) => {
                overtime = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Holidays", {
            onRevalidated: (f) => {
                holidays = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Schedules", {
            onRevalidated: (f) => {
                templates = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Schedule_History", {
            onRevalidated: (f) => {
                scheduleHistory = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Custom_Breaks", {
            onRevalidated: (f) => {
                customBreaks = f;
                refreshDashboard();
            },
        }),
        PayrollStore.getTable("Generated_Payroll", {
            onRevalidated: (f) => {
                generated = f;
                refreshDashboard();
            },
        }),
    ]);
    const tableLabels = [
        "Employees",
        "Time_Entries",
        "TimeEntry_Dispute",
        "Compensation",
        "Settings",
        "Overtime",
        "Holidays",
        "Schedules",
        "Schedule_History",
        "Custom_Breaks",
        "Generated_Payroll",
    ];
    const failedTables = tableLabels.filter((_, i) => settled[i].status === "rejected");
    const settledValue = (result, fallback) => result.status === "fulfilled" ? result.value : fallback;
    employees = settledValue(settled[0], []);
    timeEntries = settledValue(settled[1], []);
    disputes = settledValue(settled[2], []);
    compensation = settledValue(settled[3], []);
    settings = settledValue(settled[4], []);
    overtime = settledValue(settled[5], []);
    holidays = settledValue(settled[6], []);
    templates = settledValue(settled[7], []);
    scheduleHistory = settledValue(settled[8], []);
    customBreaks = settledValue(settled[9], []);
    generated = settledValue(settled[10], []);
    const roleHint = getActiveRole() === "HR" ? "HR Read-Only Preview active." : "FINANCE Full Control active.";
    setNotice(`Loaded ${employees.filter((e) => String(e.Status ?? "").trim() === "Active").length} active employees across ${getAvailableCutoffs(timeEntries).length} cutoff periods — ${roleHint}${failedTables.length > 0 ? ` Some tables failed to load: ${failedTables.join(", ")}.` : ""}`);
    document.addEventListener("periodchange", (event) => {
        const detailPeriod = event.detail?.period ?? "";
        explicitCutoff = /^\d{4}-\d{2}-(01|16)$/.test(detailPeriod) ? detailPeriod : explicitCutoff;
        syncCutoffSelect(true);
        const cutoffSelect = document.getElementById("periodSelect");
        if (cutoffSelect?.value) {
            updateAll(cutoffSelect.value);
        }
    });
    document.addEventListener("rolechange", () => {
        syncRoleBanner();
        refreshDashboard();
    });
    document.addEventListener("headerready", () => {
        syncCutoffSelect(false);
        const cutoffSelect = document.getElementById("periodSelect");
        if (cutoffSelect?.value) {
            updateAll(cutoffSelect.value);
        }
    });
    syncCutoffSelect(false);
    const cutoffSelect = document.getElementById("periodSelect");
    if (cutoffSelect?.value) {
        updateAll(cutoffSelect.value);
    }
}
initTheme();
requireAuth();
void initLandingPage();
