import { PayrollStore } from "../../shared/store.js";
import { requireAuth, getActorLabel } from "../../shared/auth.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { computePayrollEngine, getCutoffRange, getCutoffLabel, getCutoffKey, getCurrentCutoffKey, previousCutoffKey, setCachedCutoffConfig, normalizeDate, normalizeTimestamp, } from "../../shared/payrollEngine.js";
import { initTheme } from "../../shared/theme.js";
/**
 * Reads the Action By identity from a Logs row across all header aliases,
 * never returning raw "undefined"/blank for an empty cell.
 */
function pickActor(row) {
    const rec = row;
    const keys = [
        "ActionBy",
        "actionBy",
        "Action By",
        "Performed By",
        "PerformedBy",
        "UpdatedBy",
        "User",
        "Email",
    ];
    for (const key of keys) {
        const v = rec[key];
        if (v !== undefined && v !== null && String(v).trim() !== "" && String(v).trim().toLowerCase() !== "undefined") {
            return String(v);
        }
    }
    return "";
}
const PERIOD_STORAGE_KEY = "ejdi_period";
const php = (n) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
function getUpdatedBy() {
    return getActorLabel();
}
/**
 * Checks whether Generated_Payroll in Google Sheets has a locked run matching the cutoff key.
 */
function hasLockedRunForCutoff(generated, key) {
    const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    for (const g of generated) {
        const texts = [String(g.SSID ?? ""), String(g.Period ?? "")];
        for (const text of texts) {
            let parsedKey = "";
            const iso = text.match(/(\d{4}-\d{2}-(01|16))/);
            const compact = text.match(/(\d{4})(\d{2})(01|16)/);
            const label = text.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*?(\d{4})/);
            if (iso) {
                parsedKey = iso[1];
            }
            else if (compact) {
                parsedKey = `${compact[1]}-${compact[2]}-${compact[3]}`;
            }
            else if (label) {
                const monthIndex = monthNames.indexOf(label[1].toLowerCase());
                if (monthIndex >= 0) {
                    parsedKey = `${label[3]}-${String(monthIndex + 1).padStart(2, "0")}-${Number(label[2]) <= 15 ? "01" : "16"}`;
                }
            }
            if (parsedKey === key)
                return true;
        }
    }
    const month = key.slice(0, 7);
    return generated.some((g) => normalizeDate(g.TimeStamp).slice(0, 7) === month);
}
function resolveStatutoryFlagsForCutoff(generated, key) {
    const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const findMatch = () => {
        for (const g of generated) {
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
    const matched = findMatch();
    if (matched) {
        if (matched.IncludeSSS !== undefined &&
            matched.IncludePhilHealth !== undefined &&
            matched.IncludePagIBIG !== undefined) {
            const toBool = (v) => v === true || String(v).toLowerCase() === "true";
            return {
                includeSSS: toBool(matched.IncludeSSS),
                includePhilHealth: toBool(matched.IncludePhilHealth),
                includePagIBIG: toBool(matched.IncludePagIBIG),
            };
        }
        const ssidMatch = String(matched.SSID ?? "").match(/-S([01])P([01])I([01])/i);
        if (ssidMatch) {
            return {
                includeSSS: ssidMatch[1] === "1",
                includePhilHealth: ssidMatch[2] === "1",
                includePagIBIG: ssidMatch[3] === "1",
            };
        }
    }
    const isFirstCutoff = key.endsWith("-01");
    return {
        includeSSS: isFirstCutoff,
        includePhilHealth: isFirstCutoff,
        includePagIBIG: !isFirstCutoff,
    };
}
function computePayslipRows(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffKey, cutoffStart, cutoffEnd, statutoryFlags) {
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
        statutoryFlags,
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
        gross: r.gross,
        sss: r.sss,
        philhealth: r.philhealth,
        pagibig: r.pagibig,
        statutory: r.statutory,
        dtrMinuteDeduction: r.dtrMinuteDeduction,
        otherDeductions: r.otherDeductions,
        dtrDeduction: r.dtrDeduction,
        totalDeductions: r.totalDeductions,
        net: r.net,
    }));
}
function buildPayslipBlockHtml(row, cutoffLabel) {
    return `
    <div class="payslip-sheet">
      <div class="payslip-header">
        <div>
          <strong>EJDalanon Incorporated</strong>
          <div class="tab-meta">${escapeHtml(row.name)} (ID: ${row.employeeId})</div>
        </div>
        <div class="payslip-badge-col">
          <span class="pill pill-dark">NET: ${php(row.net)}</span>
          <span class="tab-meta">${escapeHtml(cutoffLabel)}</span>
        </div>
      </div>

      <div class="payslip-section">
        <div class="payslip-section-title">Earnings (${row.days} of ${row.scheduledDays} scheduled days)</div>
        <div class="payslip-line"><span>Basic Pay</span><strong>${php(row.basic)}</strong></div>
        <div class="payslip-line"><span>Holiday Pay</span><strong>${php(row.holidayPay)}</strong></div>
        <div class="payslip-line"><span>Overtime Pay</span><strong>${php(row.otPay)}</strong></div>
        <div class="payslip-line"><span>Allowances</span><strong>${php(row.allowances)}</strong></div>
        <div class="payslip-line payslip-subtotal"><span>Gross Earnings</span><strong>${php(row.gross)}</strong></div>
      </div>

      <div class="payslip-section">
        <div class="payslip-section-title">Deductions</div>
        <div class="payslip-line"><span>SSS Contribution</span><strong>−${php(row.sss)}</strong></div>
        <div class="payslip-line"><span>PhilHealth Contribution</span><strong>−${php(row.philhealth)}</strong></div>
        <div class="payslip-line"><span>Pag-IBIG Contribution</span><strong>−${php(row.pagibig)}</strong></div>
        <div class="payslip-line"><span>DTR &amp; Loan Deductions</span><strong>−${php(row.dtrDeduction)}</strong></div>
        <div class="payslip-line payslip-subtotal"><span>Total Deductions</span><strong>−${php(row.totalDeductions)}</strong></div>
      </div>

      <div class="payslip-total">
        <span>Net Take-Home Pay</span>
        <strong>${php(row.net)}</strong>
      </div>
    </div>
  `;
}
function openPdfPayslipPrintWindow(rows, cutoffLabel, pdfFilename) {
    const popup = window.open("", "_blank", "width=820,height=920");
    if (!popup)
        return false;
    const sheetsHtml = rows
        .map((row, index) => `
        <section class="pdf-page${index < rows.length - 1 ? " page-break" : ""}">
          ${buildPayslipBlockHtml(row, cutoffLabel)}
        </section>`)
        .join("");
    popup.document.open();
    popup.document.write(`<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${escapeHtml(pdfFilename)}</title>
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
        color: #0a0a0a;
        background: #ffffff;
        padding: 24px;
        line-height: 1.4;
      }
      .pdf-page {
        max-width: 640px;
        margin: 0 auto 24px auto;
        border: 1.5px solid #0a0a0a;
        padding: 22px 26px;
      }
      .page-break {
        break-after: page;
        page-break-after: always;
      }
      .payslip-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
        padding-bottom: 12px;
        border-bottom: 2px solid #0a0a0a;
        margin-bottom: 14px;
      }
      .payslip-badge-col {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 4px;
      }
      .pill-dark {
        background: #0a0a0a;
        color: #ffffff;
        padding: 3px 8px;
        border-radius: 4px;
        font-size: 12px;
        font-weight: 700;
      }
      .tab-meta {
        font-size: 12px;
        color: #525252;
      }
      .payslip-section {
        margin-bottom: 14px;
      }
      .payslip-section-title {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #525252;
        margin-bottom: 6px;
      }
      .payslip-line {
        display: flex;
        justify-content: space-between;
        font-size: 13px;
        padding: 3px 0;
      }
      .payslip-subtotal {
        border-top: 1px solid #d4d4d4;
        padding-top: 6px;
        margin-top: 4px;
      }
      .payslip-total {
        display: flex;
        justify-content: space-between;
        border-top: 2px solid #0a0a0a;
        padding-top: 10px;
        font-size: 15px;
        font-weight: 700;
      }
      @media print {
        @page { size: A4 portrait; margin: 14mm; }
        body { padding: 0; }
        .pdf-page { margin: 0 auto; }
      }
    </style>
  </head>
  <body>
    ${sheetsHtml}
    <script>
      window.onload = function () {
        setTimeout(function () {
          window.focus();
          window.print();
        }, 120);
      };
    </script>
  </body>
</html>`);
    popup.document.close();
    return true;
}
async function initReportsPayslips() {
    const notice = document.getElementById("reportsNotice");
    const setNotice = (message) => {
        if (notice)
            notice.textContent = message;
    };
    let generated = [];
    let updates = [];
    let logs = [];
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
    let payslipRows = [];
    let isLockedSource = false;
    let cutoffKey = getCurrentCutoffKey();
    let range = getCutoffRange(cutoffKey);
    let cutoffStart = range.start;
    let cutoffEnd = range.end;
    let runsSortKey = "TimeStamp";
    let runsSortDir = "desc";
    let updatesSortKey = "TimeStamp";
    let updatesSortDir = "desc";
    let logsSortKey = "TimeStamp";
    let logsSortDir = "desc";
    let runsPage = 1;
    let updatesPage = 1;
    let logsPage = 1;
    const pageSize = 10;
    const paginate = (rows, page, size) => {
        const total = rows.length;
        const pages = Math.max(1, Math.ceil(total / size));
        const clamped = Math.min(Math.max(1, page), pages);
        return {
            pageRows: rows.slice((clamped - 1) * size, clamped * size),
            page: clamped,
            pages,
            total,
        };
    };
    const setPager = (infoId, prevId, nextId, page, pages, total) => {
        const info = document.getElementById(infoId);
        if (info)
            info.textContent = `Page ${page} of ${pages} · ${total} row${total === 1 ? "" : "s"}`;
        const prev = document.getElementById(prevId);
        const next = document.getElementById(nextId);
        if (prev)
            prev.disabled = page <= 1;
        if (next)
            next.disabled = page >= pages;
    };
    const bindSortOnce = (table, onSort) => {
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
        bindSortableHeaders(table, onSort);
    };
    const rebuildPayslipDataset = () => {
        const statutoryFlags = resolveStatutoryFlagsForCutoff(generated, cutoffKey);
        payslipRows = computePayslipRows(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffKey, cutoffStart, cutoffEnd, statutoryFlags);
        isLockedSource = hasLockedRunForCutoff(generated, cutoffKey);
        const sourceTag = document.getElementById("payslipSourceTag");
        if (sourceTag) {
            sourceTag.textContent = isLockedSource ? "Locked Run · PDF Ready" : "Live Draft · PDF Ready";
        }
    };
    const renderGeneratedPayroll = () => {
        const tbody = document.getElementById("generatedPayrollBody");
        if (!tbody)
            return;
        const sortType = runsSortKey === "TimeStamp" ? "date" : "string";
        const sorted = sortRows(generated, (r) => r[runsSortKey], runsSortDir, sortType);
        const { pageRows, page, pages, total } = paginate(sorted, runsPage, pageSize);
        runsPage = page;
        tbody.innerHTML =
            pageRows
                .map((r) => `
          <tr>
            <td class="mono">${escapeHtml(normalizeTimestamp(r.TimeStamp) || r.TimeStamp)}</td>
            <td class="mono">${escapeHtml(r.SSID)}</td>
            <td>${escapeHtml(r.actionBy)}</td>
          </tr>`)
                .join("") ||
                `<tr><td colspan="3" class="empty-cell">No locked payroll runs recorded yet.</td></tr>`;
        setPager("runsPageInfo", "runsPrev", "runsNext", page, pages, total);
    };
    const renderUpdates = () => {
        const tbody = document.getElementById("updatesBody");
        if (!tbody)
            return;
        const sortType = updatesSortKey === "TimeStamp" ? "date" : "string";
        const sorted = sortRows(updates, (r) => r[updatesSortKey], updatesSortDir, sortType);
        const { pageRows, page, pages, total } = paginate(sorted, updatesPage, pageSize);
        updatesPage = page;
        tbody.innerHTML =
            pageRows
                .map((r) => `
          <tr>
            <td class="mono"><strong>${escapeHtml(r.Table)}</strong></td>
            <td>${escapeHtml(r.UpdatedBy)}</td>
            <td class="mono">${escapeHtml(normalizeTimestamp(r.TimeStamp) || r.TimeStamp)}</td>
            <td><span class="pill pill-dark">Cached</span></td>
          </tr>`)
                .join("") ||
                `<tr><td colspan="4" class="empty-cell">No cache update rows found.</td></tr>`;
        setPager("updatesPageInfo", "updatesPrev", "updatesNext", page, pages, total);
    };
    const renderLogs = () => {
        const tbody = document.getElementById("logsBody");
        if (!tbody)
            return;
        const normalized = logs.map((r) => ({
            TimeStamp: r.TimeStamp,
            actionBy: pickActor(r) || "—",
            Type: r.Type,
            Data: r.Data,
        }));
        const sortType = logsSortKey === "TimeStamp" ? "date" : "string";
        const sorted = sortRows(normalized, (r) => r[logsSortKey], logsSortDir, sortType);
        const { pageRows, page, pages, total } = paginate(sorted, logsPage, pageSize);
        logsPage = page;
        tbody.innerHTML =
            pageRows
                .map((r) => `
          <tr>
            <td class="mono">${escapeHtml(normalizeTimestamp(r.TimeStamp) || r.TimeStamp)}</td>
            <td>${escapeHtml(r.actionBy)}</td>
            <td><span class="pill pill-outline">${escapeHtml(r.Type)}</span></td>
            <td class="mono">${escapeHtml(r.Data)}</td>
          </tr>`)
                .join("") || `<tr><td colspan="4" class="empty-cell">No audit logs found.</td></tr>`;
        setPager("logsPageInfo", "logsPrev", "logsNext", page, pages, total);
    };
    const populatePayslipSelect = () => {
        const select = document.getElementById("payslipEmpSelect");
        if (!select)
            return;
        const previous = select.value;
        select.innerHTML = payslipRows
            .map((r) => `<option value="${r.employeeId}">${r.employeeId} · ${escapeHtml(r.name)}</option>`)
            .join("");
        if (previous && payslipRows.some((r) => String(r.employeeId) === previous)) {
            select.value = previous;
        }
    };
    const getSelectedPayslipRow = () => {
        const select = document.getElementById("payslipEmpSelect");
        const id = Number(select?.value ?? "");
        return payslipRows.find((r) => r.employeeId === id) ?? payslipRows[0];
    };
    const renderPayslip = () => {
        const card = document.getElementById("payslipPreviewCard");
        if (!card)
            return;
        const row = getSelectedPayslipRow();
        if (!row) {
            card.innerHTML = `<div class="empty-cell">No active employee payslip data for ${escapeHtml(getCutoffLabel(cutoffKey))}.</div>`;
            return;
        }
        card.innerHTML = buildPayslipBlockHtml(row, getCutoffLabel(cutoffKey));
    };
    const renderAll = () => {
        rebuildPayslipDataset();
        renderGeneratedPayroll();
        renderUpdates();
        renderLogs();
        populatePayslipSelect();
        renderPayslip();
    };
    const populateReportsPeriodOptions = () => {
        const reportsPeriodSelect = document.getElementById("reportsPeriodSelect");
        if (!reportsPeriodSelect)
            return;
        reportsPeriodSelect.innerHTML = "";
        let key = getCurrentCutoffKey(settings);
        for (let i = 0; i < 12; i++) {
            const opt = document.createElement("option");
            opt.value = key;
            opt.textContent = getCutoffLabel(key, settings);
            reportsPeriodSelect.appendChild(opt);
            key = previousCutoffKey(key);
        }
    };
    const syncCutoffPeriod = (explicitPeriod, honorExplicit = false) => {
        setCachedCutoffConfig(settings);
        populateReportsPeriodOptions();
        const reportsPeriodSelect = document.getElementById("reportsPeriodSelect");
        const periodSelect = reportsPeriodSelect ||
            document.getElementById("periodSelect");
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
    const logPdfExport = async (summary) => {
        const actor = getUpdatedBy();
        const entry = {
            TimeStamp: normalizeTimestamp(new Date()),
            actionBy: actor,
            Type: "PAYSLIP_PDF",
            Data: summary,
        };
        logs.push(entry);
        renderLogs();
        await PayrollStore.mutateTable({
            action: "appendRow",
            table: "Logs",
            row: {
                TimeStamp: entry.TimeStamp,
                actionBy: entry.actionBy,
                Type: entry.Type,
                Data: entry.Data,
            },
            updatedBy: actor,
        }).catch(() => undefined);
    };
    const setupTabs = () => {
        const tabButtons = document.querySelectorAll(".tab-btn[data-tab]");
        const panels = document.querySelectorAll("[data-tab-panel]");
        tabButtons.forEach((btn) => {
            const target = btn.dataset.tab;
            btn.addEventListener("click", () => {
                tabButtons.forEach((b) => {
                    const match = b.dataset.tab === target;
                    b.classList.toggle("active", match);
                    b.setAttribute("aria-selected", String(match));
                });
                panels.forEach((p) => {
                    p.hidden = p.dataset.tabPanel !== target;
                });
                const runsActions = document.getElementById("runsTabActions");
                if (runsActions)
                    runsActions.hidden = target !== "runs";
            });
        });
    };
    const setupSortingAndPagination = () => {
        bindSortOnce(document.getElementById("generatedPayrollTable"), (key, dir) => {
            runsSortKey = key;
            runsSortDir = dir;
            runsPage = 1;
            renderGeneratedPayroll();
        });
        bindSortOnce(document.getElementById("updatesTable"), (key, dir) => {
            updatesSortKey = key;
            updatesSortDir = dir;
            updatesPage = 1;
            renderUpdates();
        });
        bindSortOnce(document.getElementById("logsTable"), (key, dir) => {
            logsSortKey = key;
            logsSortDir = dir;
            logsPage = 1;
            renderLogs();
        });
        document.getElementById("runsPrev")?.addEventListener("click", () => {
            runsPage -= 1;
            renderGeneratedPayroll();
        });
        document.getElementById("runsNext")?.addEventListener("click", () => {
            runsPage += 1;
            renderGeneratedPayroll();
        });
        document.getElementById("updatesPrev")?.addEventListener("click", () => {
            updatesPage -= 1;
            renderUpdates();
        });
        document.getElementById("updatesNext")?.addEventListener("click", () => {
            updatesPage += 1;
            renderUpdates();
        });
        document.getElementById("logsPrev")?.addEventListener("click", () => {
            logsPage -= 1;
            renderLogs();
        });
        document.getElementById("logsNext")?.addEventListener("click", () => {
            logsPage += 1;
            renderLogs();
        });
    };
    const exportGovRemittancesCsv = () => {
        const label = getCutoffLabel(cutoffKey);
        const headers = [
            "Cutoff Period",
            "Employee ID",
            "Employee Name",
            "Basic Pay",
            "SSS",
            "PhilHealth",
            "Pag-IBIG",
            "Total Statutory",
            "Net Pay",
        ];
        const lines = [
            headers.join(","),
            ...payslipRows.map((r) => [
                `"${label}"`,
                r.employeeId,
                `"${r.name.replace(/"/g, '""')}"`,
                r.basic.toFixed(2),
                r.sss.toFixed(2),
                r.philhealth.toFixed(2),
                r.pagibig.toFixed(2),
                r.statutory.toFixed(2),
                r.net.toFixed(2),
            ].join(",")),
        ];
        const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `EJDI_Gov_Remittances_${cutoffKey}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        setNotice(`Exported government remittances CSV for ${label} (${payslipRows.length} employees).`);
    };
    const reload = async (forceRefresh = false) => {
        setNotice("Loading reports and payslip data from Google Sheets...");
        try {
            const settled = await Promise.allSettled([
                PayrollStore.getTable("Generated_Payroll", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        generated = fresh;
                        rebuildPayslipDataset();
                        renderGeneratedPayroll();
                    },
                }),
                PayrollStore.getTable("Updates", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        updates = fresh;
                        renderUpdates();
                    },
                }),
                PayrollStore.getTable("Logs", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        logs = fresh;
                        renderLogs();
                    },
                }),
                PayrollStore.getTable("Employees", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        employees = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Compensation", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        compensation = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Settings", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        settings = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Overtime", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        overtime = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Time_Entries", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        timeEntries = fresh;
                        syncCutoffPeriod();
                        renderAll();
                    },
                }),
                PayrollStore.getTable("TimeEntry_Dispute", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        disputes = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Schedules", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        templates = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Schedule_History", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        history = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Custom_Breaks", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        breaks = fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Holidays", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        holidays = fresh;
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
            generated = settledValue(settled[0], "Generated_Payroll");
            updates = settledValue(settled[1], "Updates");
            logs = settledValue(settled[2], "Logs");
            employees = settledValue(settled[3], "Employees");
            compensation = settledValue(settled[4], "Compensation");
            settings = settledValue(settled[5], "Settings");
            overtime = settledValue(settled[6], "Overtime");
            timeEntries = settledValue(settled[7], "Time_Entries");
            disputes = settledValue(settled[8], "TimeEntry_Dispute");
            templates = settledValue(settled[9], "Schedules");
            history = settledValue(settled[10], "Schedule_History");
            breaks = settledValue(settled[11], "Custom_Breaks");
            holidays = settledValue(settled[12], "Holidays");
            syncCutoffPeriod();
            renderAll();
            if (failedTables.length > 0) {
                setNotice(`Loaded ${payslipRows.length} employee payslips for ${getCutoffLabel(cutoffKey)}, but these tables failed to load: ${failedTables.join(", ")}.`);
            }
            else {
                setNotice(`Loaded ${payslipRows.length} employee payslips for ${getCutoffLabel(cutoffKey)} (${generated.length} runs, ${updates.length} updates, ${logs.length} logs).`);
            }
        }
        catch (err) {
            renderAll();
            setNotice(err instanceof Error ? err.message : "Failed to load reports data.");
        }
    };
    setupTabs();
    setupSortingAndPagination();
    document.getElementById("payslipEmpSelect")?.addEventListener("change", () => renderPayslip());
    document
        .querySelector('[data-action="export-gov-csv"]')
        ?.addEventListener("click", () => exportGovRemittancesCsv());
    document
        .querySelector('[data-action="save-single-pdf"]')
        ?.addEventListener("click", async () => {
        const row = getSelectedPayslipRow();
        if (!row)
            return;
        const label = getCutoffLabel(cutoffKey);
        const filename = `EJDI_Payslip_${row.employeeId}_${cutoffKey}.pdf`;
        const opened = openPdfPayslipPrintWindow([row], label, filename);
        if (!opened) {
            window.print();
        }
        await logPdfExport(`Saved PDF payslip for ${row.name} (${row.employeeId}) · ${label}`);
        setNotice(`Ready to save ${filename} via Save as PDF.`);
    });
    document
        .querySelector('[data-action="export-pdf-payslips"]')
        ?.addEventListener("click", async () => {
        if (payslipRows.length === 0) {
            setNotice("No active employee payslips available for this cutoff.");
            return;
        }
        const label = getCutoffLabel(cutoffKey);
        const filename = `EJDI_Payslips_Batch_${cutoffKey}.pdf`;
        const opened = openPdfPayslipPrintWindow(payslipRows, label, filename);
        if (!opened) {
            window.print();
        }
        await logPdfExport(`Exported batch PDF payslips (${payslipRows.length} employees) · ${label}`);
        setNotice(`Opened batch PDF layout (${payslipRows.length} payslips) — choose "Save as PDF" (${filename}).`);
    });
    const handlePeriod = (period, honorExplicit = false) => {
        syncCutoffPeriod(period, honorExplicit);
        renderAll();
        setNotice(`Loaded ${payslipRows.length} employee payslips for ${getCutoffLabel(cutoffKey)}.`);
    };
    document.getElementById("reportsPeriodSelect")?.addEventListener("change", (event) => {
        const nextPeriod = event.target.value;
        try {
            sessionStorage.setItem(PERIOD_STORAGE_KEY, nextPeriod);
        }
        catch {
            /* Ignore storage errors */
        }
        handlePeriod(nextPeriod, true);
    });
    document.addEventListener("periodchange", (event) => {
        handlePeriod(event.detail?.period, true);
    });
    document.addEventListener("headerready", () => {
        handlePeriod();
    });
    await reload();
}
requireAuth();
void initReportsPayslips();
initTheme();
