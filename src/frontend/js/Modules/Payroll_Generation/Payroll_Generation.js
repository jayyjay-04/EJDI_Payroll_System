import { PayrollStore } from "../../shared/store.js";
import { requireAuth } from "../../shared/auth.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { computePayrollEngine, getCutoffRange, getCutoffLabel, getCutoffKey, getCurrentCutoffKey, round2, getRateSetting, setCachedCutoffConfig, normalizeDate, normalizeTimestamp, } from "../../shared/payrollEngine.js";
import { initTheme } from "../../shared/theme.js";
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
const LEGACY_ROLE_STORAGE_KEY = "ejdi_role";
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
function getUpdatedBy() {
    try {
        return sessionStorage.getItem("ejdi_user") || "Payroll Officer";
    }
    catch {
        return "Payroll Officer";
    }
}
function computeDraft(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffStart, cutoffEnd) {
    const cutoffKey = cutoffStart.endsWith("-01")
        ? cutoffStart.slice(0, 7) + "-01"
        : cutoffStart.slice(0, 7) + "-16";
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
        lateUtOverbreakMins: Math.round((r.dtrMinuteDeduction / (r.basic > 0 && r.days > 0 ? r.basic / r.days / 8 / 60 : 1)) * 100) / 100,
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
    let generatedPayroll = [];
    let draft = [];
    let cutoffKey = getCurrentCutoffKey();
    let lastAppliedStatutoryCutoff = "";
    let range = getCutoffRange(cutoffKey);
    let cutoffStart = range.start;
    let cutoffEnd = range.end;
    let customRangeActive = false;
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
    const findLockedRun = (key) => {
        const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
        for (const g of generatedPayroll) {
            const texts = [String(g.SSID ?? ""), String(g.Period ?? "")];
            for (const text of texts) {
                const iso = text.match(/(\d{4}-\d{2}-(01|16))/);
                if (iso && iso[1] === key)
                    return g;
                const compact = text.match(/(\d{4})(\d{2})(01|16)/);
                if (compact && `${compact[1]}-${compact[2]}-${compact[3]}` === key)
                    return g;
                const label = text.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*?(\d{4})/);
                if (label) {
                    const monthIdx = monthNames.indexOf(label[1].toLowerCase());
                    if (monthIdx >= 0) {
                        const matchedKey = `${label[3]}-${String(monthIdx + 1).padStart(2, "0")}-${Number(label[2]) <= 15 ? "01" : "16"}`;
                        if (matchedKey === key)
                            return g;
                    }
                }
            }
        }
        return null;
    };
    const applyCutoffStatutoryDefaults = (key) => {
        const isFirstCutoff = key.endsWith("-01");
        const sssBox = document.getElementById("toggleSSS");
        const phBox = document.getElementById("togglePhilHealth");
        const piBox = document.getElementById("togglePagIBIG");
        if (sssBox)
            sssBox.checked = isFirstCutoff;
        if (phBox)
            phBox.checked = isFirstCutoff;
        if (piBox)
            piBox.checked = !isFirstCutoff;
    };
    const updateToggleLabels = () => {
        const sssPct = (getRateSetting(settings, "SSS_Rate", 0.12) * 100).toFixed(1);
        const phPct = (getRateSetting(settings, "PhilHealth_Rate", 0.05) * 100).toFixed(1);
        const piPct = (getRateSetting(settings, "PagIBIG_Rate", 0.02) * 100).toFixed(1);
        const sssEl = document.getElementById("labelSSS");
        const phEl = document.getElementById("labelPhilHealth");
        const piEl = document.getElementById("labelPagIBIG");
        if (sssEl)
            sssEl.textContent = `SSS (${sssPct}%)`;
        if (phEl)
            phEl.textContent = `PhilHealth (${phPct}%)`;
        if (piEl)
            piEl.textContent = `Pag-IBIG (${piPct}%)`;
    };
    const populateKpis = (displayRows) => {
        const activeEl = document.getElementById("activeEmployeesKpi");
        const grossEl = document.getElementById("grossEarningsKpi");
        const dedEl = document.getElementById("totalDeductionsKpi");
        const dedSubEl = document.getElementById("totalDeductionsSub");
        const netEl = document.getElementById("netPayKpi");
        const netSubEl = document.getElementById("netPaySub");
        const badgeEl = document.getElementById("payrollCutoffBadge");
        const lockedRun = findLockedRun(cutoffKey);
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
        if (netSubEl) {
            netSubEl.textContent = lockedRun
                ? `Locked (${lockedRun.SSID || "Generated_Payroll"})`
                : "Ready for verification";
        }
        if (badgeEl) {
            const baseLabel = customRangeActive
                ? `${cutoffStart} – ${cutoffEnd}`
                : getCutoffLabel(cutoffKey, settings);
            badgeEl.textContent = lockedRun ? `${baseLabel} · LOCKED` : baseLabel;
        }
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
    const parseLockedStatutoryFlags = (run) => {
        if (!run)
            return null;
        if (run.IncludeSSS !== undefined &&
            run.IncludePhilHealth !== undefined &&
            run.IncludePagIBIG !== undefined) {
            const toBool = (v) => v === true || String(v).toLowerCase() === "true";
            return {
                includeSSS: toBool(run.IncludeSSS),
                includePhilHealth: toBool(run.IncludePhilHealth),
                includePagIBIG: toBool(run.IncludePagIBIG),
            };
        }
        const match = String(run.SSID ?? "").match(/-S([01])P([01])I([01])/i);
        if (match) {
            return {
                includeSSS: match[1] === "1",
                includePhilHealth: match[2] === "1",
                includePagIBIG: match[3] === "1",
            };
        }
        return null;
    };
    const applyRolePermissions = () => {
        const isHr = getActiveRole() === "HR";
        const lockedRun = findLockedRun(cutoffKey);
        const isLocked = Boolean(lockedRun);
        const lockedFlags = parseLockedStatutoryFlags(lockedRun);
        const sssBox = document.getElementById("toggleSSS");
        const phBox = document.getElementById("togglePhilHealth");
        const piBox = document.getElementById("togglePagIBIG");
        if (lockedFlags) {
            if (sssBox)
                sssBox.checked = lockedFlags.includeSSS;
            if (phBox)
                phBox.checked = lockedFlags.includePhilHealth;
            if (piBox)
                piBox.checked = lockedFlags.includePagIBIG;
        }
        [sssBox, phBox, piBox].forEach((box) => {
            if (box)
                box.disabled = isLocked || isHr;
        });
        document
            .querySelectorAll('[data-action="lock-save-run"]')
            .forEach((btn) => {
            btn.disabled = isHr || isLocked;
            btn.textContent = isLocked ? "Run Locked" : "Lock & Save Run";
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
        setCachedCutoffConfig(settings);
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
                .map((d) => getCutoffKey(d, settings))
                .filter((k) => k.length > 0))).sort()
            : [];
        const latestEntryCutoff = entryCutoffs[entryCutoffs.length - 1] ?? "";
        if (latestEntryCutoff &&
            !(honorExplicit && resolved) &&
            (!resolved || !entryCutoffs.includes(resolved))) {
            resolved = latestEntryCutoff;
        }
        if (!resolved)
            resolved = getCurrentCutoffKey(settings);
        cutoffKey = resolved;
        range = getCutoffRange(cutoffKey, settings);
        cutoffStart = range.start;
        cutoffEnd = range.end;
        customRangeActive = false;
        const fromInput = document.getElementById("customRangeFrom");
        const toInput = document.getElementById("customRangeTo");
        if (fromInput)
            fromInput.value = cutoffStart;
        if (toInput)
            toInput.value = cutoffEnd;
        if (lastAppliedStatutoryCutoff !== cutoffKey) {
            applyCutoffStatutoryDefaults(cutoffKey);
            lastAppliedStatutoryCutoff = cutoffKey;
        }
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
                        employees = fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Compensation", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        compensation = fresh;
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
                        overtime = fresh;
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("Time_Entries", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        timeEntries = fresh;
                        syncCutoffPeriod();
                        recomputeAndRender();
                    },
                }),
                PayrollStore.getTable("TimeEntry_Dispute", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        disputes = fresh;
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
                PayrollStore.getTable("Generated_Payroll", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        generatedPayroll = fresh;
                        renderAll();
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
            employees = settledValue(settled[0], "Employees");
            compensation = settledValue(settled[1], "Compensation");
            settings = settledValue(settled[2], "Settings");
            overtime = settledValue(settled[3], "Overtime");
            timeEntries = settledValue(settled[4], "Time_Entries");
            disputes = settledValue(settled[5], "TimeEntry_Dispute");
            templates = settledValue(settled[6], "Schedules");
            history = settledValue(settled[7], "Schedule_History");
            breaks = settledValue(settled[8], "Custom_Breaks");
            holidays = settledValue(settled[9], "Holidays");
            generatedPayroll = settledValue(settled[10], "Generated_Payroll");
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
    const recomputeBtn = document.querySelector('[data-action="recompute-draft"]');
    recomputeBtn?.addEventListener("click", async () => {
        await reload(true);
    });
    document.getElementById("btnApplyCustomRange")?.addEventListener("click", () => {
        const fromVal = document.getElementById("customRangeFrom")?.value || "";
        const toVal = document.getElementById("customRangeTo")?.value || "";
        if (!fromVal || !toVal || fromVal > toVal) {
            setNotice("Custom range requires valid From and To dates (From <= To).");
            return;
        }
        cutoffStart = fromVal;
        cutoffEnd = toVal;
        customRangeActive = true;
        recomputeAndRender();
        setNotice(`Applied custom payroll date range: ${cutoffStart} – ${cutoffEnd}.`);
    });
    const lockBtn = document.querySelector('[data-action="lock-save-run"]');
    lockBtn?.addEventListener("click", async () => {
        if (getActiveRole() === "HR") {
            setNotice("HR preview mode is read-only. Switch to FINANCE to lock payroll runs.");
            return;
        }
        const existingLock = findLockedRun(cutoffKey);
        if (existingLock) {
            setNotice(`Payroll run for ${getCutoffLabel(cutoffKey)} is already locked (${existingLock.SSID}).`);
            applyRolePermissions();
            return;
        }
        const label = getCutoffLabel(cutoffKey);
        if (!window.confirm(`Lock and save payroll run for ${label} to Generated_Payroll?`))
            return;
        const includeSSS = isStatEnabled("toggleSSS");
        const includePhilHealth = isStatEnabled("togglePhilHealth");
        const includePagIBIG = isStatEnabled("togglePagIBIG");
        const displayRows = toDisplayRows(draft);
        const grossEarnings = round2(displayRows.reduce((s, r) => s + r.basic + r.holidayOt + r.allowances, 0));
        const totalDeductions = round2(displayRows.reduce((s, r) => s + r.statutory + r.dtrDeduction, 0));
        const netPay = round2(displayRows.reduce((s, r) => s + r.net, 0));
        const timeStamp = normalizeTimestamp(new Date());
        const runStamp = timeStamp.replace(/\D/g, "").slice(0, 12);
        const flagTag = `S${includeSSS ? 1 : 0}P${includePhilHealth ? 1 : 0}I${includePagIBIG ? 1 : 0}`;
        const runId = `RUN-${cutoffKey}-${runStamp.slice(8, 12)}-${flagTag}`;
        const actor = getUpdatedBy();
        const newLockRow = {
            TimeStamp: timeStamp,
            SSID: runId,
            actionBy: actor,
            Period: label,
            Employees: displayRows.length,
            Gross: grossEarnings,
            Deductions: totalDeductions,
            NetPay: netPay,
            IncludeSSS: includeSSS,
            IncludePhilHealth: includePhilHealth,
            IncludePagIBIG: includePagIBIG,
        };
        setNotice(`Locking payroll run for ${label} in Google Sheets...`);
        if (lockBtn)
            lockBtn.disabled = true;
        try {
            await PayrollStore.mutateTable({
                action: "appendRow",
                table: "Generated_Payroll",
                row: newLockRow,
                updatedBy: actor,
                includeSSS,
                includePhilHealth,
                includePagIBIG,
            });
            generatedPayroll = [...generatedPayroll, newLockRow];
            try {
                generatedPayroll = await PayrollStore.getTable("Generated_Payroll", {
                    forceRefresh: true,
                });
            }
            catch {
                /* Keep optimistic row if immediate re-fetch fails */
            }
            renderAll();
            setNotice(`Payroll run locked and saved to Google Sheets for ${label} (${runId}, Net Pay: ${php(netPay)}).`);
        }
        catch (err) {
            setNotice(`Failed to lock payroll run in Google Sheets: ${err instanceof Error ? err.message : String(err)}`);
        }
        finally {
            applyRolePermissions();
        }
    });
    await reload();
}
requireAuth();
void initPayrollGeneration();
initTheme();
