import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { computePayrollEngine, getCutoffRange, getCutoffLabel, getCurrentCutoffKey, round2, getRateSetting, normalizeDate, normalizeTimestamp, } from "../../shared/payrollEngine.js";
import { initTheme } from "../../shared/theme.js";
const ANTI_SPAM_MINUTES = 10;
const SLOT_COUNT = 6;
const DEFAULT_BREAK1_MINS = 60;
const DEFAULT_BREAK2_MINS = 20;
const STANDARD_WORK_DAYS_PER_MONTH = 22;
const DEMO_STATE_KEY = "ejdi_demo_state";
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
const LEGACY_ROLE_STORAGE_KEY = "ejdi_role";
const DEFAULT_SHIFT_WINDOW = {
    startMinutes: 480,
    endMinutes: 1020,
    overnight: false,
    graceMinutes: 0,
};
const php = (n) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
function getActiveRole() {
    try {
        const raw = (sessionStorage.getItem(ROLE_STORAGE_KEY) ||
            sessionStorage.getItem(LEGACY_ROLE_STORAGE_KEY) ||
            "FINANCE").toUpperCase();
        return raw === "HR" ? "HR" : "FINANCE";
    }
    catch {
        return "FINANCE";
    }
}
function readDemoOverlay() {
    try {
        const raw = localStorage.getItem(DEMO_STATE_KEY);
        if (!raw)
            return {};
        return JSON.parse(raw);
    }
    catch {
        return {};
    }
}
function writeDemoOverlay(patch) {
    try {
        const existing = readDemoOverlay();
        localStorage.setItem(DEMO_STATE_KEY, JSON.stringify({ ...existing, ...patch }));
    }
    catch {
        return;
    }
}
function computeDraft(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffStart, cutoffEnd) {
    const cutoffKey = cutoffStart.endsWith("-01") ? cutoffStart.slice(0, 7) + "-01" : cutoffStart.slice(0, 7) + "-16";
    const input = {
        employees,
        compensation,
        settings,
        overtime,
        timeEntries,
        disputes,
        templates,
        history,
        breaks,
        holidays,
        cutoffKey,
        cutoffStart,
        cutoffEnd,
    };
    const rows = computePayrollEngine(input);
    return rows.map((r) => ({
        employeeId: r.employeeId,
        name: r.name,
        days: r.days,
        scheduledDays: r.scheduledDays,
        basic: r.basic,
        holidayPay: r.holidayPay,
        otPay: r.otPay,
        holidayOt: r.holidayOt,
        allowances: r.allowances,
        sss: r.sss,
        philhealth: r.philhealth,
        pagibig: r.pagibig,
        lateUtOverbreakMins: Math.round(r.dtrMinuteDeduction / (r.basic > 0 ? (r.basic / r.days / 8 / 60) : 1) * 100) / 100,
        dtrMinuteDeduction: r.dtrMinuteDeduction,
        otherDeductions: r.otherDeductions,
        dtrDeduction: r.dtrDeduction,
    }));
}
async function initPayrollGeneration() {
    const notice = document.getElementById("payrollGenNotice");
    const setNotice = (message) => {
        if (notice)
            notice.textContent = message;
    };
    let employees = [];
    let compensation = [];
    let settings = [];
    let overtime = [];
    let timeEntries = [];
    let disputes = [];
    let templates = [];
    let history = [];
    let breaks = [];
    let holidays = [];
    let draft = [];
    let cutoffKey = getCurrentCutoffKey();
    let range = getCutoffRange(cutoffKey);
    let cutoffStart = range.start;
    let cutoffEnd = range.end;
    let sortKey = "employeeId";
    let sortDir = "asc";
    let currentPage = 1;
    let pageSize = 10;
    const isStatEnabled = (id) => document.getElementById(id)?.checked ?? true;
    const toDisplayRows = (rows) => {
        const useSss = isStatEnabled("toggleSSS");
        const usePh = isStatEnabled("togglePhilHealth");
        const usePi = isStatEnabled("togglePagIBIG");
        return rows.map((row) => {
            const statutory = round2((useSss ? row.sss : 0) + (usePh ? row.philhealth : 0) + (usePi ? row.pagibig : 0));
            const net = round2(row.basic + row.holidayOt + row.allowances - statutory - row.dtrDeduction);
            return { ...row, statutory, net };
        });
    };
    const updateToggleLabels = () => {
        const sssPct = (getRateSetting(settings, "SSS_Rate", 0.12) * 100).toFixed(1);
        const phPct = (getRateSetting(settings, "PhilHealth_Rate", 0.05) * 100).toFixed(1);
        const piPct = (getRateSetting(settings, "PagIBIG_Rate", 0.02) * 100).toFixed(1);
        const sssEl = document.getElementById("labelSSS");
        const phEl = document.getElementById("labelPhilHealth");
        const piEl = document.getElementById("labelPagIBIG");
        if (sssEl)
            sssEl.textContent = `(${sssPct}%)`;
        if (phEl)
            phEl.textContent = `(${phPct}%)`;
        if (piEl)
            piEl.textContent = `(${piPct}%)`;
    };
    const populateKpis = (displayRows) => {
        const activeEl = document.getElementById("activeEmployeesKpi");
        const grossEl = document.getElementById("grossEarningsKpi");
        const dedEl = document.getElementById("totalDeductionsKpi");
        const dedSubEl = document.getElementById("totalDeductionsSub");
        const netEl = document.getElementById("netPayKpi");
        const badgeEl = document.getElementById("payrollCutoffBadge");
        let gross = 0;
        let statTotal = 0;
        let dtrTotal = 0;
        let deductions = 0;
        let net = 0;
        for (const r of displayRows) {
            gross += r.basic + r.holidayOt + r.allowances;
            statTotal += r.statutory;
            dtrTotal += r.dtrDeduction;
            deductions += r.statutory + r.dtrDeduction;
            net += r.net;
        }
        if (activeEl)
            activeEl.textContent = String(displayRows.length);
        if (grossEl)
            grossEl.textContent = php(round2(gross));
        if (dedEl)
            dedEl.textContent = php(round2(deductions));
        if (dedSubEl) {
            dedSubEl.textContent = `Stat. ${php(round2(statTotal))} · DTR/Loans ${php(round2(dtrTotal))}`;
        }
        if (netEl)
            netEl.textContent = php(round2(net));
        if (badgeEl)
            badgeEl.textContent = getCutoffLabel(cutoffKey);
    };
    const renderRegister = (displayRows) => {
        const tbody = document.getElementById("payrollRegisterBody");
        if (!tbody)
            return;
        const search = (document.getElementById("payrollSearch")?.value || "")
            .trim()
            .toLowerCase();
        const filtered = search
            ? displayRows.filter((r) => String(r.employeeId).includes(search) || r.name.toLowerCase().includes(search))
            : displayRows;
        const sortType = sortKey === "name" ? "string" : "number";
        const sorted = sortRows(filtered, (row) => row[sortKey], sortDir, sortType);
        const total = sorted.length;
        const pages = Math.max(1, Math.ceil(total / pageSize));
        currentPage = Math.min(Math.max(1, currentPage), pages);
        const pageRows = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);
        tbody.innerHTML =
            pageRows
                .map((row) => {
                const holidayOtTitle = `Holiday: ${php(row.holidayPay)} · OT: ${php(row.otPay)}`;
                const dtrDedTitle = `${row.lateUtOverbreakMins} min late/UT/overbreak (${php(row.dtrMinuteDeduction)}) · Other/Loans (${php(row.otherDeductions)})`;
                return `
            <tr>
              <td class="mono">${row.employeeId}</td>
              <td><strong>${escapeHtml(row.name)}</strong></td>
              <td class="num" title="${row.days} of ${row.scheduledDays} scheduled days">${row.days}</td>
              <td class="num">${php(row.basic)}</td>
              <td class="num" title="${escapeHtml(holidayOtTitle)}">${php(row.holidayOt)}</td>
              <td class="num">${php(row.allowances)}</td>
              <td class="num">−${php(row.statutory)}</td>
              <td class="num" title="${escapeHtml(dtrDedTitle)}">−${php(row.dtrDeduction)}</td>
              <td class="num"><strong>${php(row.net)}</strong></td>
            </tr>`;
            })
                .join("") ||
                `<tr><td colspan="9" class="empty-cell">No active employees match the current filter.</td></tr>`;
        const info = document.getElementById("payrollPageInfo");
        if (info) {
            info.textContent = `Page ${currentPage} of ${pages} · ${total} row${total === 1 ? "" : "s"}`;
        }
        const prevBtn = document.getElementById("payrollPrev");
        const nextBtn = document.getElementById("payrollNext");
        if (prevBtn)
            prevBtn.disabled = currentPage <= 1;
        if (nextBtn)
            nextBtn.disabled = currentPage >= pages;
    };
    const applyRolePermissions = () => {
        const isHr = getActiveRole() === "HR";
        document
            .querySelectorAll('[data-action="lock-save-run"]')
            .forEach((btn) => {
            btn.disabled = isHr;
        });
    };
    const renderAll = () => {
        updateToggleLabels();
        const displayRows = toDisplayRows(draft);
        populateKpis(displayRows);
        renderRegister(displayRows);
        applyRolePermissions();
    };
    const recomputeAndRender = () => {
        draft = computeDraft(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffStart, cutoffEnd);
        renderAll();
    };
    const syncCutoffPeriod = (explicitPeriod, honorExplicit = false) => {
        const periodSelect = document.getElementById("periodSelect");
        let resolved = explicitPeriod && /^\d{4}-\d{2}-(01|16)$/.test(explicitPeriod) ? explicitPeriod : "";
        if (!resolved) {
            try {
                const saved = sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
                if (/^\d{4}-\d{2}-(01|16)$/.test(saved))
                    resolved = saved;
            }
            catch {
                resolved = "";
            }
        }
        if (!resolved && periodSelect && /^\d{4}-\d{2}-(01|16)$/.test(periodSelect.value)) {
            resolved = periodSelect.value;
        }
        const entryCutoffs = timeEntries.length > 0
            ? Array.from(new Set(timeEntries
                .map((te) => normalizeDate(te["Time Entry"]))
                .filter((d) => d.length >= 10)
                .map((d) => Number(d.slice(8, 10)) <= 15 ? `${d.slice(0, 7)}-01` : `${d.slice(0, 7)}-16`))).sort()
            : [];
        const latestEntryCutoff = entryCutoffs[entryCutoffs.length - 1] ?? "";
        if (latestEntryCutoff &&
            !(honorExplicit && resolved) &&
            (!resolved || !entryCutoffs.includes(resolved))) {
            resolved = latestEntryCutoff;
        }
        if (!resolved)
            resolved = getCurrentCutoffKey();
        cutoffKey = resolved;
        range = getCutoffRange(cutoffKey);
        cutoffStart = range.start;
        cutoffEnd = range.end;
        if (periodSelect && periodSelect.value !== cutoffKey) {
            const hasOption = Array.from(periodSelect.options).some((o) => o.value === cutoffKey);
            if (hasOption)
                periodSelect.value = cutoffKey;
        }
    };
    const setupTableSorting = () => {
        const table = document.getElementById("payrollRegisterTable");
        if (!table || table.dataset.sortBound === "true")
            return;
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
            sortKey = key;
            sortDir = dir;
            currentPage = 1;
            renderRegister(toDisplayRows(draft));
        });
    };
    const reload = async (forceRefresh = false) => {
        setNotice("Loading payroll data from Google Sheets...");
        try {
            const settled = await Promise.allSettled([
                PayrollStore.getTable("Employees", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        employees = overlay.employees ?? fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Compensation", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        compensation = overlay.compensation ?? fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Settings", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        settings = fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Overtime", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        overtime = overlay.overtime ?? fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Time_Entries", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        timeEntries = overlay.timeEntries ?? fresh;
                        syncCutoffPeriod();
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("TimeEntry_Dispute", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        disputes = overlay.disputes ?? fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Schedules", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        templates = fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Schedule_History", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        history = fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Custom_Breaks", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        breaks = fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Holidays", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        holidays = fresh;
                        recomputeAndRender();
                    },
                }),
            ]);
            const failedTables = [];
            const settledValue = (result, table) => {
                if (result.status === "fulfilled")
                    return result.value;
                failedTables.push(table);
                return [];
            };
            const empData = settledValue(settled[0], "Employees");
            const compData = settledValue(settled[1], "Compensation");
            const setData = settledValue(settled[2], "Settings");
            const otData = settledValue(settled[3], "Overtime");
            const teData = settledValue(settled[4], "Time_Entries");
            const dispData = settledValue(settled[5], "TimeEntry_Dispute");
            const schedData = settledValue(settled[6], "Schedules");
            const histData = settledValue(settled[7], "Schedule_History");
            const breakData = settledValue(settled[8], "Custom_Breaks");
            const holData = settledValue(settled[9], "Holidays");
            const overlay = readDemoOverlay();
            employees = overlay.employees ?? empData;
            compensation = overlay.compensation ?? compData;
            settings = setData;
            overtime = overlay.overtime ?? otData;
            timeEntries = overlay.timeEntries ?? teData;
            disputes = overlay.disputes ?? dispData;
            templates = schedData;
            history = histData;
            breaks = breakData;
            holidays = holData;
            syncCutoffPeriod();
            recomputeAndRender();
            if (failedTables.length > 0) {
                setNotice(`Computed draft payroll for ${draft.length} active employees (${getCutoffLabel(cutoffKey)}), but these tables failed to load: ${failedTables.join(", ")}.`);
            }
            else {
                setNotice(`Computed draft payroll for ${draft.length} active employees (${getCutoffLabel(cutoffKey)}).`);
            }
        }
        catch (err) {
            recomputeAndRender();
            setNotice(err instanceof Error ? err.message : "Failed to load payroll data.");
        }
    };
    setupTableSorting();
    ["toggleSSS", "togglePhilHealth", "togglePagIBIG"].forEach((id) => {
        document.getElementById(id)?.addEventListener("change", () => {
            renderAll();
        });
    });
    document.getElementById("payrollSearch")?.addEventListener("input", () => {
        currentPage = 1;
        renderRegister(toDisplayRows(draft));
    });
    document.getElementById("payrollPrev")?.addEventListener("click", () => {
        currentPage -= 1;
        renderRegister(toDisplayRows(draft));
    });
    document.getElementById("payrollNext")?.addEventListener("click", () => {
        currentPage += 1;
        renderRegister(toDisplayRows(draft));
    });
    document.getElementById("payrollPageSize")?.addEventListener("change", (event) => {
        pageSize = Number(event.target.value) || 10;
        currentPage = 1;
        renderRegister(toDisplayRows(draft));
    });
    const handlePeriod = (period, honorExplicit = false) => {
        syncCutoffPeriod(period, honorExplicit);
        currentPage = 1;
        recomputeAndRender();
        setNotice(`Computed draft payroll for ${draft.length} active employees (${getCutoffLabel(cutoffKey)}).`);
    };
    document.addEventListener("periodchange", (event) => {
        handlePeriod(event.detail?.period, true);
    });
    document.addEventListener("headerready", () => {
        handlePeriod();
    });
    document.addEventListener("rolechange", () => {
        applyRolePermissions();
    });
    const recomputeBtn = document.querySelector('[data-action="recompute-draft"]');
    recomputeBtn?.addEventListener("click", async () => {
        await reload(true);
    });
    const lockBtn = document.querySelector('[data-action="lock-save-run"]');
    lockBtn?.addEventListener("click", async () => {
        if (getActiveRole() === "HR") {
            setNotice("HR preview mode is read-only. Switch to FINANCE to lock payroll runs.");
            return;
        }
        const label = getCutoffLabel(cutoffKey);
        if (!window.confirm(`Lock and save payroll run for ${label} to Generated_Payroll?`))
            return;
        const displayRows = toDisplayRows(draft);
        const grossEarnings = round2(displayRows.reduce((s, r) => s + r.basic + r.holidayOt + r.allowances, 0));
        const totalDeductions = round2(displayRows.reduce((s, r) => s + r.statutory + r.dtrDeduction, 0));
        const netPay = round2(displayRows.reduce((s, r) => s + r.net, 0));
        const timeStamp = normalizeTimestamp(new Date());
        const runStamp = timeStamp.replace(/\D/g, "").slice(0, 12);
        const runId = `RUN-${runStamp.slice(0, 8)}-${runStamp.slice(8, 12)}`;
        setNotice(`Locking payroll run for ${label}...`);
        let sheetError = "";
        try {
            await PayrollStore.mutateTable({
                action: "appendRow",
                table: "Generated_Payroll",
                row: {
                    TimeStamp: timeStamp,
                    SSID: runId,
                    actionBy: "Payroll Officer",
                    Period: label,
                    Employees: displayRows.length,
                    Gross: grossEarnings,
                    Deductions: totalDeductions,
                    NetPay: netPay,
                },
                updatedBy: "Payroll Officer",
            });
        }
        catch (err) {
            sheetError = err instanceof Error ? err.message : "Generated_Payroll write failed.";
        }
        const overlay = readDemoOverlay();
        const existingRuns = (overlay.lockedRuns ?? []).filter((r) => r.cutoffKey !== cutoffKey);
        existingRuns.push({
            cutoffKey,
            cutoffLabel: label,
            timeStamp,
            actionBy: "Payroll Officer",
            employeeCount: displayRows.length,
            grossEarnings,
            totalDeductions,
            netPay,
            rows: displayRows,
        });
        writeDemoOverlay({ lockedRuns: existingRuns });
        if (sheetError) {
            setNotice(`Run saved locally for ${label}; Generated_Payroll write failed: ${sheetError}`);
        }
        else {
            setNotice(`Payroll run locked and saved for ${label} (Net Pay: ${php(netPay)}).`);
        }
    });
    await reload();
}
void initPayrollGeneration();
initTheme();
