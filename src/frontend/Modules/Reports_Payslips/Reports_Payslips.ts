import { PayrollStore } from "../../shared/store.js";
import { requireAuth, getActorLabel } from "../../shared/auth.js";
import { sortRows, bindSortableHeaders, SortDirection, SortType } from "../../shared/tableSort.js";
import {
  computePayrollEngine,
  getCutoffRange,
  getCutoffLabel,
  getCutoffKey,
  getCurrentCutoffKey,
  previousCutoffKey,
  setCachedCutoffConfig,
  normalizeDate,
  normalizeTimestamp,
  EngineInput,
  EmployeeRow,
  StatutoryFlags,
} from "../../shared/payrollEngine.js";
import { initTheme } from "../../shared/theme.js";

interface GeneratedPayrollRow {
  TimeStamp: string;
  SSID: string;
  Period?: string;
  NetPay?: number | string;
  actionBy: string;
  IncludeSSS?: boolean | string;
  IncludePhilHealth?: boolean | string;
  IncludePagIBIG?: boolean | string;
}

interface UpdateRow {
  Table: string;
  UpdatedBy: string;
  TimeStamp: string;
}

interface LogRow {
  TimeStamp: string;
  ActionBy?: string;
  actionBy?: string;
  "Action By"?: string;
  "Performed By"?: string;
  UpdatedBy?: string;
  User?: string;
  Email?: string;
  Type: string;
  Data: string;
}

/**
 * Reads the Action By identity from a Logs row across all header aliases,
 * never returning raw "undefined"/blank for an empty cell.
 */
function pickActor(row: LogRow): string {
  const rec = row as unknown as Record<string, unknown>;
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

interface CompensationRow {
  "Employee ID": number;
  Type: string;
  Description: string;
  Amount: number;
  Frequency: string;
  Effective_Date?: string;
}

interface SettingRow {
  Parameter: string;
  Value: number;
}

interface OvertimeRow {
  "Employee ID": number;
  Date: string;
  Hours: number;
}

interface TimeEntryRow {
  "Employee ID": number;
  "Time Entry": string;
}

interface DisputeRow {
  Date: string;
  "Employee ID": number;
  "Time Entry 1"?: string | null;
  "Time Entry 2"?: string | null;
  "Time Entry 3"?: string | null;
  "Time Entry 4"?: string | null;
  "Time Entry 5"?: string | null;
  "Time Entry 6"?: string | null;
  Remarks: string;
}

interface ScheduleTemplateRow {
  "Schedule ID": string;
  Monday: string | null;
  Tuesday: string | null;
  Wednesday: string | null;
  Thursday: string | null;
  Friday: string | null;
  Saturday: string | null;
  Sunday: string | null;
  "Grace Period": number | null;
}

interface ScheduleHistoryRow {
  "Employee ID": number;
  "Schedule ID": string;
  Effective_From: string;
  Effective_To: string;
}

interface CustomBreakRow {
  "Employee ID": number;
  "Break 1 Mins": number;
  "Break 2 Mins": number;
  Effective_From: string;
  Effective_To: string;
}

interface HolidayRow {
  Date: string;
  "Holiday Name"?: string;
  Type: string;
}

interface PayslipComputedRow {
  employeeId: number;
  name: string;
  days: number;
  scheduledDays: number;
  basic: number;
  holidayPay: number;
  otPay: number;
  holidayOt: number;
  allowances: number;
  gross: number;
  sss: number;
  philhealth: number;
  pagibig: number;
  statutory: number;
  dtrMinuteDeduction: number;
  otherDeductions: number;
  dtrDeduction: number;
  totalDeductions: number;
  net: number;
}

const PERIOD_STORAGE_KEY = "ejdi_period";

const php = (n: number): string =>
  `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getUpdatedBy(): string {
  return getActorLabel();
}

/**
 * Checks whether Generated_Payroll in Google Sheets has a locked run matching the cutoff key.
 */
function hasLockedRunForCutoff(generated: GeneratedPayrollRow[], key: string): boolean {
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
      } else if (compact) {
        parsedKey = `${compact[1]}-${compact[2]}-${compact[3]}`;
      } else if (label) {
        const monthIndex = monthNames.indexOf(label[1].toLowerCase());
        if (monthIndex >= 0) {
          parsedKey = `${label[3]}-${String(monthIndex + 1).padStart(2, "0")}-${Number(label[2]) <= 15 ? "01" : "16"}`;
        }
      }
      if (parsedKey === key) return true;
    }
  }
  const month = key.slice(0, 7);
  return generated.some((g) => normalizeDate(g.TimeStamp).slice(0, 7) === month);
}

function resolveStatutoryFlagsForCutoff(
  generated: GeneratedPayrollRow[],
  key: string
): StatutoryFlags {
  const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const findMatch = (): GeneratedPayrollRow | null => {
    for (const g of generated) {
      const texts = [String(g.SSID ?? ""), String(g.Period ?? "")];
      for (const text of texts) {
        const iso = text.match(/(\d{4}-\d{2}-(01|16))/);
        if (iso && iso[1] === key) return g;

        const compact = text.match(/(\d{4})(\d{2})(01|16)/);
        if (compact && `${compact[1]}-${compact[2]}-${compact[3]}` === key) return g;

        const label = text.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*?(\d{4})/);
        if (label) {
          const monthIdx = monthNames.indexOf(label[1].toLowerCase());
          if (monthIdx >= 0) {
            const matchedKey = `${label[3]}-${String(monthIdx + 1).padStart(2, "0")}-${
              Number(label[2]) <= 15 ? "01" : "16"
            }`;
            if (matchedKey === key) return g;
          }
        }
      }
    }
    return null;
  };

  const matched = findMatch();
  if (matched) {
    if (
      matched.IncludeSSS !== undefined &&
      matched.IncludePhilHealth !== undefined &&
      matched.IncludePagIBIG !== undefined
    ) {
      const toBool = (v: unknown): boolean => v === true || String(v).toLowerCase() === "true";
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

function computePayslipRows(
  employees: EmployeeRow[],
  compensation: CompensationRow[],
  settings: SettingRow[],
  overtime: OvertimeRow[],
  timeEntries: TimeEntryRow[],
  disputes: DisputeRow[],
  templates: ScheduleTemplateRow[],
  history: ScheduleHistoryRow[],
  breaks: CustomBreakRow[],
  holidays: HolidayRow[],
  cutoffKey: string,
  cutoffStart: string,
  cutoffEnd: string,
  statutoryFlags?: StatutoryFlags
): PayslipComputedRow[] {
  const input: EngineInput = {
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

  return rows.map((r): PayslipComputedRow => ({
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

function buildPayslipBlockHtml(row: PayslipComputedRow, cutoffLabel: string): string {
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

function openPdfPayslipPrintWindow(
  rows: PayslipComputedRow[],
  cutoffLabel: string,
  pdfFilename: string
): boolean {
  const popup = window.open("", "_blank", "width=820,height=920");
  if (!popup) return false;

  const sheetsHtml = rows
    .map(
      (row, index) => `
        <section class="pdf-page${index < rows.length - 1 ? " page-break" : ""}">
          ${buildPayslipBlockHtml(row, cutoffLabel)}
        </section>`
    )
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

async function initReportsPayslips(): Promise<void> {
  const notice = document.getElementById("reportsNotice");
  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };

  let generated: GeneratedPayrollRow[] = [];
  let updates: UpdateRow[] = [];
  let logs: LogRow[] = [];
  let employees: EmployeeRow[] = [];
  let compensation: CompensationRow[] = [];
  let settings: SettingRow[] = [];
  let overtime: OvertimeRow[] = [];
  let timeEntries: TimeEntryRow[] = [];
  let disputes: DisputeRow[] = [];
  let templates: ScheduleTemplateRow[] = [];
  let history: ScheduleHistoryRow[] = [];
  let breaks: CustomBreakRow[] = [];
  let holidays: HolidayRow[] = [];

  let payslipRows: PayslipComputedRow[] = [];
  let isLockedSource = false;

  let cutoffKey = getCurrentCutoffKey();
  let range = getCutoffRange(cutoffKey);
  let cutoffStart = range.start;
  let cutoffEnd = range.end;

  let runsSortKey = "TimeStamp";
  let runsSortDir: SortDirection = "desc";
  let updatesSortKey = "TimeStamp";
  let updatesSortDir: SortDirection = "desc";
  let logsSortKey = "TimeStamp";
  let logsSortDir: SortDirection = "desc";

  let runsPage = 1;
  let updatesPage = 1;
  let logsPage = 1;
  const pageSize = 10;

  const paginate = <T,>(rows: T[], page: number, size: number) => {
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

  const setPager = (
    infoId: string,
    prevId: string,
    nextId: string,
    page: number,
    pages: number,
    total: number
  ): void => {
    const info = document.getElementById(infoId);
    if (info) info.textContent = `Page ${page} of ${pages} · ${total} row${total === 1 ? "" : "s"}`;
    const prev = document.getElementById(prevId) as HTMLButtonElement | null;
    const next = document.getElementById(nextId) as HTMLButtonElement | null;
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= pages;
  };

  const bindSortOnce = (
    table: HTMLTableElement | null,
    onSort: (key: string, dir: SortDirection) => void
  ): void => {
    if (!table || table.dataset.sortBound === "true") return;
    table.dataset.sortBound = "true";
    table.querySelectorAll<HTMLTableCellElement>("th[data-sort-key]").forEach((th) => {
      if (!th.querySelector(".sort-indicator")) {
        const indicator = document.createElement("span");
        indicator.className = "sort-indicator";
        indicator.textContent = "⇅";
        th.appendChild(indicator);
      }
    });
    bindSortableHeaders(table, onSort);
  };

  const rebuildPayslipDataset = (): void => {
    const statutoryFlags = resolveStatutoryFlagsForCutoff(generated, cutoffKey);
    payslipRows = computePayslipRows(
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
      statutoryFlags
    );
    isLockedSource = hasLockedRunForCutoff(generated, cutoffKey);

    const sourceTag = document.getElementById("payslipSourceTag");
    if (sourceTag) {
      sourceTag.textContent = isLockedSource ? "Locked Run · PDF Ready" : "Live Draft · PDF Ready";
    }
  };

  const renderGeneratedPayroll = (): void => {
    const tbody = document.getElementById("generatedPayrollBody");
    if (!tbody) return;

    const sortType: SortType = runsSortKey === "TimeStamp" ? "date" : "string";
    const sorted = sortRows(
      generated,
      (r) => (r as unknown as Record<string, string>)[runsSortKey],
      runsSortDir,
      sortType
    );
    const { pageRows, page, pages, total } = paginate(sorted, runsPage, pageSize);
    runsPage = page;

    tbody.innerHTML =
      pageRows
        .map(
          (r) => `
          <tr>
            <td class="mono">${escapeHtml(normalizeTimestamp(r.TimeStamp) || r.TimeStamp)}</td>
            <td class="mono">${escapeHtml(r.SSID)}</td>
            <td>${escapeHtml(r.actionBy)}</td>
          </tr>`
        )
        .join("") ||
      `<tr><td colspan="3" class="empty-cell">No locked payroll runs recorded yet.</td></tr>`;

    setPager("runsPageInfo", "runsPrev", "runsNext", page, pages, total);
  };

  const renderUpdates = (): void => {
    const tbody = document.getElementById("updatesBody");
    if (!tbody) return;

    const sortType: SortType = updatesSortKey === "TimeStamp" ? "date" : "string";
    const sorted = sortRows(
      updates,
      (r) => (r as unknown as Record<string, string>)[updatesSortKey],
      updatesSortDir,
      sortType
    );
    const { pageRows, page, pages, total } = paginate(sorted, updatesPage, pageSize);
    updatesPage = page;

    tbody.innerHTML =
      pageRows
        .map(
          (r) => `
          <tr>
            <td class="mono"><strong>${escapeHtml(r.Table)}</strong></td>
            <td>${escapeHtml(r.UpdatedBy)}</td>
            <td class="mono">${escapeHtml(normalizeTimestamp(r.TimeStamp) || r.TimeStamp)}</td>
            <td><span class="pill pill-dark">Cached</span></td>
          </tr>`
        )
        .join("") ||
      `<tr><td colspan="4" class="empty-cell">No cache update rows found.</td></tr>`;

    setPager("updatesPageInfo", "updatesPrev", "updatesNext", page, pages, total);
  };

  const renderLogs = (): void => {
    const tbody = document.getElementById("logsBody");
    if (!tbody) return;

    const normalized = logs.map((r) => ({
      TimeStamp: r.TimeStamp,
      actionBy: pickActor(r) || "—",
      Type: r.Type,
      Data: r.Data,
    }));

    const sortType: SortType = logsSortKey === "TimeStamp" ? "date" : "string";
    const sorted = sortRows(
      normalized,
      (r) => (r as unknown as Record<string, string>)[logsSortKey],
      logsSortDir,
      sortType
    );
    const { pageRows, page, pages, total } = paginate(sorted, logsPage, pageSize);
    logsPage = page;

    tbody.innerHTML =
      pageRows
        .map(
          (r) => `
          <tr>
            <td class="mono">${escapeHtml(normalizeTimestamp(r.TimeStamp) || r.TimeStamp)}</td>
            <td>${escapeHtml(r.actionBy)}</td>
            <td><span class="pill pill-outline">${escapeHtml(r.Type)}</span></td>
            <td class="mono">${escapeHtml(r.Data)}</td>
          </tr>`
        )
        .join("") || `<tr><td colspan="4" class="empty-cell">No audit logs found.</td></tr>`;

    setPager("logsPageInfo", "logsPrev", "logsNext", page, pages, total);
  };

  const populatePayslipSelect = (): void => {
    const select = document.getElementById("payslipEmpSelect") as HTMLSelectElement | null;
    if (!select) return;
    const previous = select.value;
    select.innerHTML = payslipRows
      .map(
        (r) =>
          `<option value="${r.employeeId}">${r.employeeId} · ${escapeHtml(r.name)}</option>`
      )
      .join("");
    if (previous && payslipRows.some((r) => String(r.employeeId) === previous)) {
      select.value = previous;
    }
  };

  const getSelectedPayslipRow = (): PayslipComputedRow | undefined => {
    const select = document.getElementById("payslipEmpSelect") as HTMLSelectElement | null;
    const id = Number(select?.value ?? "");
    return payslipRows.find((r) => r.employeeId === id) ?? payslipRows[0];
  };

  const renderPayslip = (): void => {
    const card = document.getElementById("payslipPreviewCard");
    if (!card) return;
    const row = getSelectedPayslipRow();
    if (!row) {
      card.innerHTML = `<div class="empty-cell">No active employee payslip data for ${escapeHtml(getCutoffLabel(cutoffKey))}.</div>`;
      return;
    }
    card.innerHTML = buildPayslipBlockHtml(row, getCutoffLabel(cutoffKey));
  };

  const renderAll = (): void => {
    rebuildPayslipDataset();
    renderGeneratedPayroll();
    renderUpdates();
    renderLogs();
    populatePayslipSelect();
    renderPayslip();
  };

  const populateReportsPeriodOptions = (): void => {
    const reportsPeriodSelect = document.getElementById(
      "reportsPeriodSelect"
    ) as HTMLSelectElement | null;
    if (!reportsPeriodSelect) return;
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

  const syncCutoffPeriod = (explicitPeriod?: string, honorExplicit = false): void => {
    setCachedCutoffConfig(settings);
    populateReportsPeriodOptions();
    const reportsPeriodSelect = document.getElementById(
      "reportsPeriodSelect"
    ) as HTMLSelectElement | null;
    const periodSelect =
      reportsPeriodSelect ||
      (document.getElementById("periodSelect") as HTMLSelectElement | null);
    let resolved =
      explicitPeriod && /^\d{4}-\d{2}-(01|16)$/.test(explicitPeriod) ? explicitPeriod : "";

    if (!resolved) {
      try {
        const saved = sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
        if (/^\d{4}-\d{2}-(01|16)$/.test(saved)) resolved = saved;
      } catch {
        resolved = "";
      }
    }

    if (!resolved && periodSelect && /^\d{4}-\d{2}-(01|16)$/.test(periodSelect.value)) {
      resolved = periodSelect.value;
    }

    const entryCutoffs =
      timeEntries.length > 0
        ? Array.from(
            new Set(
              timeEntries
                .map((te) => normalizeDate(te["Time Entry"]))
                .filter((d) => d.length >= 10)
                .map((d) => getCutoffKey(d, settings))
                .filter((k) => k.length > 0)
            )
          ).sort()
        : [];
    const latestEntryCutoff = entryCutoffs[entryCutoffs.length - 1] ?? "";

    if (
      latestEntryCutoff &&
      !(honorExplicit && resolved) &&
      (!resolved || !entryCutoffs.includes(resolved))
    ) {
      resolved = latestEntryCutoff;
    }

    if (!resolved) resolved = getCurrentCutoffKey();

    cutoffKey = resolved;
    range = getCutoffRange(cutoffKey);
    cutoffStart = range.start;
    cutoffEnd = range.end;

    if (periodSelect && periodSelect.value !== cutoffKey) {
      const hasOption = Array.from(periodSelect.options).some((o) => o.value === cutoffKey);
      if (hasOption) periodSelect.value = cutoffKey;
    }
  };

  const logPdfExport = async (summary: string): Promise<void> => {
    const actor = getUpdatedBy();
    const entry: LogRow = {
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

  const setupTabs = (): void => {
    const tabButtons = document.querySelectorAll<HTMLButtonElement>(".tab-btn[data-tab]");
    const panels = document.querySelectorAll<HTMLElement>("[data-tab-panel]");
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
        if (runsActions) runsActions.hidden = target !== "runs";
      });
    });
  };

  const setupSortingAndPagination = (): void => {
    bindSortOnce(
      document.getElementById("generatedPayrollTable") as HTMLTableElement | null,
      (key, dir) => {
        runsSortKey = key;
        runsSortDir = dir;
        runsPage = 1;
        renderGeneratedPayroll();
      }
    );
    bindSortOnce(
      document.getElementById("updatesTable") as HTMLTableElement | null,
      (key, dir) => {
        updatesSortKey = key;
        updatesSortDir = dir;
        updatesPage = 1;
        renderUpdates();
      }
    );
    bindSortOnce(document.getElementById("logsTable") as HTMLTableElement | null, (key, dir) => {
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

  const exportGovRemittancesCsv = (): void => {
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
      ...payslipRows.map((r) =>
        [
          `"${label}"`,
          r.employeeId,
          `"${r.name.replace(/"/g, '""')}"`,
          r.basic.toFixed(2),
          r.sss.toFixed(2),
          r.philhealth.toFixed(2),
          r.pagibig.toFixed(2),
          r.statutory.toFixed(2),
          r.net.toFixed(2),
        ].join(",")
      ),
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

  const reload = async (forceRefresh = false): Promise<void> => {
    setNotice("Loading reports and payslip data from Google Sheets...");
    try {
      const settled = await Promise.allSettled([
        PayrollStore.getTable<GeneratedPayrollRow>("Generated_Payroll", {
          forceRefresh,
          onRevalidated: (fresh) => {
            generated = fresh as GeneratedPayrollRow[];
            rebuildPayslipDataset();
            renderGeneratedPayroll();
          },
        }),
        PayrollStore.getTable<UpdateRow>("Updates", {
          forceRefresh,
          onRevalidated: (fresh) => {
            updates = fresh as UpdateRow[];
            renderUpdates();
          },
        }),
        PayrollStore.getTable<LogRow>("Logs", {
          forceRefresh,
          onRevalidated: (fresh) => {
            logs = fresh as LogRow[];
            renderLogs();
          },
        }),
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh,
          onRevalidated: (fresh) => {
            employees = fresh as EmployeeRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<CompensationRow>("Compensation", {
          forceRefresh,
          onRevalidated: (fresh) => {
            compensation = fresh as CompensationRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<SettingRow>("Settings", {
          forceRefresh,
          onRevalidated: (fresh) => {
            settings = fresh as SettingRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<OvertimeRow>("Overtime", {
          forceRefresh,
          onRevalidated: (fresh) => {
            overtime = fresh as OvertimeRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<TimeEntryRow>("Time_Entries", {
          forceRefresh,
          onRevalidated: (fresh) => {
            timeEntries = fresh as TimeEntryRow[];
            syncCutoffPeriod();
            renderAll();
          },
        }),
        PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", {
          forceRefresh,
          onRevalidated: (fresh) => {
            disputes = fresh as DisputeRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<ScheduleTemplateRow>("Schedules", {
          forceRefresh,
          onRevalidated: (fresh) => {
            templates = fresh as ScheduleTemplateRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<ScheduleHistoryRow>("Schedule_History", {
          forceRefresh,
          onRevalidated: (fresh) => {
            history = fresh as ScheduleHistoryRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<CustomBreakRow>("Custom_Breaks", {
          forceRefresh,
          onRevalidated: (fresh) => {
            breaks = fresh as CustomBreakRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<HolidayRow>("Holidays", {
          forceRefresh,
          onRevalidated: (fresh) => {
            holidays = fresh as HolidayRow[];
            renderAll();
          },
        }),
      ]);

      const failedTables: string[] = [];
      const settledValue = <T,>(result: PromiseSettledResult<T[]>, table: string): T[] => {
        if (result.status === "fulfilled") return result.value;
        failedTables.push(table);
        return [];
      };
      generated = settledValue<GeneratedPayrollRow>(
        settled[0] as PromiseSettledResult<GeneratedPayrollRow[]>,
        "Generated_Payroll"
      );
      updates = settledValue<UpdateRow>(settled[1] as PromiseSettledResult<UpdateRow[]>, "Updates");
      logs = settledValue<LogRow>(settled[2] as PromiseSettledResult<LogRow[]>, "Logs");
      employees = settledValue<EmployeeRow>(settled[3] as PromiseSettledResult<EmployeeRow[]>, "Employees");
      compensation = settledValue<CompensationRow>(
        settled[4] as PromiseSettledResult<CompensationRow[]>,
        "Compensation"
      );
      settings = settledValue<SettingRow>(settled[5] as PromiseSettledResult<SettingRow[]>, "Settings");
      overtime = settledValue<OvertimeRow>(settled[6] as PromiseSettledResult<OvertimeRow[]>, "Overtime");
      timeEntries = settledValue<TimeEntryRow>(
        settled[7] as PromiseSettledResult<TimeEntryRow[]>,
        "Time_Entries"
      );
      disputes = settledValue<DisputeRow>(
        settled[8] as PromiseSettledResult<DisputeRow[]>,
        "TimeEntry_Dispute"
      );
      templates = settledValue<ScheduleTemplateRow>(
        settled[9] as PromiseSettledResult<ScheduleTemplateRow[]>,
        "Schedules"
      );
      history = settledValue<ScheduleHistoryRow>(
        settled[10] as PromiseSettledResult<ScheduleHistoryRow[]>,
        "Schedule_History"
      );
      breaks = settledValue<CustomBreakRow>(
        settled[11] as PromiseSettledResult<CustomBreakRow[]>,
        "Custom_Breaks"
      );
      holidays = settledValue<HolidayRow>(settled[12] as PromiseSettledResult<HolidayRow[]>, "Holidays");

      syncCutoffPeriod();
      renderAll();
      if (failedTables.length > 0) {
        setNotice(
          `Loaded ${payslipRows.length} employee payslips for ${getCutoffLabel(cutoffKey)}, but these tables failed to load: ${failedTables.join(", ")}.`
        );
      } else {
        setNotice(
          `Loaded ${payslipRows.length} employee payslips for ${getCutoffLabel(cutoffKey)} (${generated.length} runs, ${updates.length} updates, ${logs.length} logs).`
        );
      }
    } catch (err) {
      renderAll();
      setNotice(err instanceof Error ? err.message : "Failed to load reports data.");
    }
  };

  setupTabs();
  setupSortingAndPagination();

  document.getElementById("payslipEmpSelect")?.addEventListener("change", () => renderPayslip());

  document
    .querySelector<HTMLButtonElement>('[data-action="export-gov-csv"]')
    ?.addEventListener("click", () => exportGovRemittancesCsv());

  document
    .querySelector<HTMLButtonElement>('[data-action="save-single-pdf"]')
    ?.addEventListener("click", async () => {
      const row = getSelectedPayslipRow();
      if (!row) return;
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
    .querySelector<HTMLButtonElement>('[data-action="export-pdf-payslips"]')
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
      await logPdfExport(
        `Exported batch PDF payslips (${payslipRows.length} employees) · ${label}`
      );
      setNotice(
        `Opened batch PDF layout (${payslipRows.length} payslips) — choose "Save as PDF" (${filename}).`
      );
    });

  const handlePeriod = (period?: string, honorExplicit = false): void => {
    syncCutoffPeriod(period, honorExplicit);
    renderAll();
    setNotice(
      `Loaded ${payslipRows.length} employee payslips for ${getCutoffLabel(cutoffKey)}.`
    );
  };

  document.getElementById("reportsPeriodSelect")?.addEventListener("change", (event) => {
    const nextPeriod = (event.target as HTMLSelectElement).value;
    try {
      sessionStorage.setItem(PERIOD_STORAGE_KEY, nextPeriod);
    } catch {
      /* Ignore storage errors */
    }
    handlePeriod(nextPeriod, true);
  });

  document.addEventListener("periodchange", (event) => {
    handlePeriod((event as CustomEvent<{ period?: string }>).detail?.period, true);
  });

  document.addEventListener("headerready", () => {
    handlePeriod();
  });

  await reload();
}

requireAuth();
void initReportsPayslips();
initTheme();