import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { formatEmployeeName } from "../../shared/dateUtils.js";

interface GeneratedPayrollRow {
  TimeStamp: string;
  SSID: string;
  actionBy: string;
}

interface UpdateRow {
  Table: string;
  UpdatedBy: string;
  TimeStamp: string;
}

interface LogRow {
  TimeStamp: string;
  ActionBy: string;
  Type: string;
  Data: string;
}

interface EmployeeRow {
  "Employee ID": number;
  Name: string;
}

function renderGeneratedPayroll(rows: GeneratedPayrollRow[]): void {
  const tbody = document.getElementById("generatedPayrollBody");
  if (!tbody) return;
  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td class="mono">${r.TimeStamp}</td>
        <td class="mono">${r.SSID}</td>
        <td>${r.actionBy}</td>
      </tr>`
    )
    .join("");
}

function renderUpdates(rows: UpdateRow[]): void {
  const tbody = document.getElementById("updatesBody");
  if (!tbody) return;
  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td class="mono"><strong>${r.Table}</strong></td>
        <td>${r.UpdatedBy}</td>
        <td class="mono">${r.TimeStamp}</td>
        <td><span class="pill pill-dark">Cached</span></td>
      </tr>`
    )
    .join("");
}

function renderLogs(rows: LogRow[]): void {
  const tbody = document.getElementById("logsBody");
  if (!tbody) return;
  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td class="mono">${r.TimeStamp}</td>
        <td>${r.ActionBy}</td>
        <td><span class="pill pill-outline">${r.Type}</span></td>
        <td class="mono">${r.Data}</td>
      </tr>`
    )
    .join("");
}

function populatePayslipSelect(employees: EmployeeRow[]): void {
  const select = document.getElementById("payslipEmpSelect") as HTMLSelectElement | null;
  if (!select) return;
  select.innerHTML = employees
    .map((e) => `<option value="${e["Employee ID"]}">${formatEmployeeName(e.Name)} (${e["Employee ID"]})</option>`)
    .join("");
}

function renderPayslip(employees: EmployeeRow[]): void {
  const select = document.getElementById("payslipEmpSelect") as HTMLSelectElement | null;
  const card = document.getElementById("payslipPreviewCard");
  if (!select || !card) return;
  const id = select.value;
  const emp = employees.find((e) => String(e["Employee ID"]) === id);
  const name = emp ? formatEmployeeName(emp.Name) : id;
  card.innerHTML = `
    <div class="payslip-header">
      <div>
        <strong>EJDalanon Incorporated</strong>
        <div class="tab-meta">${name} (ID: ${id})</div>
      </div>
      <span class="pill pill-dark">NET: —</span>
    </div>
    <div class="payslip-rows">
      <div><div class="payslip-line"><span>Basic Pay</span><strong>—</strong></div></div>
      <div><div class="payslip-line"><span>Net Take-Home</span><strong>—</strong></div></div>
    </div>
  `;
}

function setupTabs(): void {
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
    });
  });
}

async function initReportsPayslips(): Promise<void> {
  const notice = document.getElementById("reportsNotice");
  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };
  setNotice("Loading reports data from Google Sheets...");

  let generated: GeneratedPayrollRow[] = [];
  let updates: UpdateRow[] = [];
  let logs: LogRow[] = [];
  let employees: EmployeeRow[] = [];

  const reload = async (forceRefresh = false): Promise<void> => {
    setNotice("Loading reports data from Google Sheets...");
    try {
      const [gpData, updData, logData, empData] = await Promise.all([
        PayrollStore.getTable<GeneratedPayrollRow>("Generated_Payroll", {
          forceRefresh,
          onRevalidated: (fresh) => {
            generated = fresh as GeneratedPayrollRow[];
            renderGeneratedPayroll(generated);
          },
        }),
        PayrollStore.getTable<UpdateRow>("Updates", {
          forceRefresh,
          onRevalidated: (fresh) => {
            updates = fresh as UpdateRow[];
            renderUpdates(updates);
          },
        }),
        PayrollStore.getTable<LogRow>("Logs", {
          forceRefresh,
          onRevalidated: (fresh) => {
            logs = fresh as LogRow[];
            renderLogs(logs);
          },
        }),
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh,
          onRevalidated: (fresh) => {
            employees = fresh as EmployeeRow[];
            populatePayslipSelect(employees);
          },
        }),
      ]);
      generated = gpData;
      updates = updData;
      logs = logData;
      employees = empData;
      renderGeneratedPayroll(generated);
      renderUpdates(updates);
      renderLogs(logs);
      populatePayslipSelect(employees);
      renderPayslip(employees);
      setNotice(`Loaded ${generated.length} payroll runs, ${updates.length} updates, ${logs.length} logs.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to load reports data.");
    }
  };

  await reload();

  setupTabs();
  document.getElementById("payslipEmpSelect")?.addEventListener("change", () => renderPayslip(employees));

  const exportCsv = document.querySelector<HTMLButtonElement>('[data-action="export-gov-csv"]');
  exportCsv?.addEventListener("click", () => {
    if (notice) notice.textContent = "Gov Remittance CSV export not yet implemented.";
  });
  const exportPdf = document.querySelector<HTMLButtonElement>('[data-action="export-pdf-payslips"]');
  exportPdf?.addEventListener("click", () => {
    if (notice) notice.textContent = "PDF payslip export not yet implemented.";
  });
}

void initReportsPayslips();

import { initTheme } from "../../shared/theme.js";
initTheme();
