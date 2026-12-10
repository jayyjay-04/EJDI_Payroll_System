import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { formatEmployeeName, normalizeDate } from "../../shared/dateUtils.js";

interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Status: string;
}

interface CompensationRow {
  "Employee ID": number;
  Type: string;
  Description: string;
  Amount: number;
  Frequency: string;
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

interface DraftRow {
  employeeId: number;
  name: string;
  days: number;
  basic: number;
  holidayOt: number;
  allowances: number;
  sss: number;
  philhealth: number;
  pagibig: number;
  dtrDeduction: number;
}

const php = (n: number): string =>
  `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function getSetting(settings: SettingRow[], key: string, fallback: number): number {
  const row = settings.find((s) => String(s.Parameter).trim() === key);
  const v = row ? Number(row.Value) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

function renderRegister(rows: DraftRow[]): void {
  const tbody = document.getElementById("payrollRegisterBody");
  const useSss = (document.getElementById("toggleSSS") as HTMLInputElement | null)?.checked ?? true;
  const usePh = (document.getElementById("togglePhilHealth") as HTMLInputElement | null)?.checked ?? true;
  const usePi = (document.getElementById("togglePagIBIG") as HTMLInputElement | null)?.checked ?? true;
  if (!tbody) return;

  tbody.innerHTML = rows
    .map((row) => {
      const statutory =
        (useSss ? row.sss : 0) +
        (usePh ? row.philhealth : 0) +
        (usePi ? row.pagibig : 0);
      const net = row.basic + row.holidayOt + row.allowances - statutory - row.dtrDeduction;
      return `
        <tr>
          <td class="mono">${row.employeeId}</td>
          <td><strong>${row.name}</strong></td>
          <td class="num">${row.days}</td>
          <td class="num">${php(row.basic)}</td>
          <td class="num">${php(row.holidayOt)}</td>
          <td class="num">${php(row.allowances)}</td>
          <td class="num">−${php(statutory)}</td>
          <td class="num">−${php(row.dtrDeduction)}</td>
          <td class="num"><strong>${php(net)}</strong></td>
        </tr>`;
    })
    .join("");
}

function populateKpis(rows: DraftRow[]): void {
  const activeEl = document.getElementById("activeEmployeesKpi");
  const grossEl = document.getElementById("grossEarningsKpi");
  const dedEl = document.getElementById("totalDeductionsKpi");
  const netEl = document.getElementById("netPayKpi");
  const useSss = (document.getElementById("toggleSSS") as HTMLInputElement | null)?.checked ?? true;
  const usePh = (document.getElementById("togglePhilHealth") as HTMLInputElement | null)?.checked ?? true;
  const usePi = (document.getElementById("togglePagIBIG") as HTMLInputElement | null)?.checked ?? true;

  let gross = 0;
  let deductions = 0;
  let net = 0;
  for (const r of rows) {
    const statutory =
      (useSss ? r.sss : 0) + (usePh ? r.philhealth : 0) + (usePi ? r.pagibig : 0);
    const rowDed = statutory + r.dtrDeduction;
    gross += r.basic + r.holidayOt + r.allowances;
    deductions += rowDed;
    net += r.basic + r.holidayOt + r.allowances - rowDed;
  }
  if (activeEl) activeEl.textContent = String(rows.length);
  if (grossEl) grossEl.textContent = php(gross);
  if (dedEl) dedEl.textContent = php(deductions);
  if (netEl) netEl.textContent = php(net);
}

async function computeDraft(
  employees: EmployeeRow[],
  compensation: CompensationRow[],
  settings: SettingRow[],
  overtime: OvertimeRow[]
): Promise<DraftRow[]> {
  const sssRate = getSetting(settings, "SSS_Rate", 0.12);
  const phRate = getSetting(settings, "PhilHealth_Rate", 0.05);
  const piRate = getSetting(settings, "PagIBIG_Rate", 0.02);
  const otMult = getSetting(settings, "OT_Multiplier", 1.25);

  const compByEmp = new Map<number, CompensationRow[]>();
  for (const c of compensation) {
    const id = c["Employee ID"];
    if (!compByEmp.has(id)) compByEmp.set(id, []);
    compByEmp.get(id)!.push(c);
  }

  const otByEmp = new Map<number, number>();
  for (const o of overtime) {
    const id = o["Employee ID"];
    otByEmp.set(id, (otByEmp.get(id) ?? 0) + Number(o.Hours ?? 0));
  }

  const active = employees.filter((e) => String(e.Status ?? "").trim() === "Active");
  const rows: DraftRow[] = [];

  for (const emp of active) {
    const id = emp["Employee ID"];
    const comps = compByEmp.get(id) ?? [];
    let basic = 0;
    let allowances = 0;
    for (const c of comps) {
      const amt = Number(c.Amount ?? 0);
      const desc = String(c.Description ?? "").toLowerCase();
      const type = String(c.Type ?? "").toUpperCase();
      if (type !== "ADD") continue;
      if (desc.includes("basic") || desc.includes("salary")) basic += amt;
      else allowances += amt;
    }
    if (basic === 0 && comps.length > 0) {
      basic = comps
        .filter((c) => String(c.Type ?? "").toUpperCase() === "ADD")
        .reduce((s, c) => s + Number(c.Amount ?? 0), 0);
      allowances = 0;
    }

    const otHours = otByEmp.get(id) ?? 0;
    const dailyBasic = basic > 0 ? basic / 22 : 0;
    const holidayOt = otHours * (dailyBasic / 8) * otMult;

    rows.push({
      employeeId: id,
      name: formatEmployeeName(emp.Name),
      days: 22,
      basic,
      holidayOt: Math.round(holidayOt * 100) / 100,
      allowances,
      sss: Math.round(basic * sssRate * 100) / 100,
      philhealth: Math.round(basic * phRate * 100) / 100,
      pagibig: Math.round(basic * piRate * 100) / 100,
      dtrDeduction: 0,
    });
  }

  return rows;
}

async function initPayrollGeneration(): Promise<void> {
  const notice = document.getElementById("payrollGenNotice");
  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };

  setNotice("Loading payroll data from Google Sheets...");

  let employees: EmployeeRow[] = [];
  let compensation: CompensationRow[] = [];
  let settings: SettingRow[] = [];
  let overtime: OvertimeRow[] = [];
  let draft: DraftRow[] = [];

  const reload = async (forceRefresh = false): Promise<void> => {
    setNotice("Loading payroll data from Google Sheets...");
    try {
      const [empData, compData, setData, otData] = await Promise.all([
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh,
          onRevalidated: (fresh) => {
            employees = fresh as EmployeeRow[];
          },
        }),
        PayrollStore.getTable<CompensationRow>("Compensation", {
          forceRefresh,
          onRevalidated: (fresh) => {
            compensation = fresh as CompensationRow[];
          },
        }),
        PayrollStore.getTable<SettingRow>("Settings", {
          forceRefresh,
          onRevalidated: (fresh) => {
            settings = fresh as SettingRow[];
          },
        }),
        PayrollStore.getTable<OvertimeRow>("Overtime", {
          forceRefresh,
          onRevalidated: (fresh) => {
            overtime = fresh as OvertimeRow[];
          },
        }),
      ]);
      employees = empData;
      compensation = compData;
      settings = setData;
      overtime = otData;

      draft = await computeDraft(employees, compensation, settings, overtime);
      renderRegister(draft);
      populateKpis(draft);
      setNotice(`Loaded ${draft.length} active employees for payroll draft.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to load payroll data.");
    }
  };

  await reload();

  ["toggleSSS", "togglePhilHealth", "togglePagIBIG"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      renderRegister(draft);
      populateKpis(draft);
    });
  });

  const recomputeBtn = document.querySelector<HTMLButtonElement>('[data-action="recompute-draft"]');
  recomputeBtn?.addEventListener("click", async () => {
    await reload(true);
  });

  const lockBtn = document.querySelector<HTMLButtonElement>('[data-action="lock-save-run"]');
  lockBtn?.addEventListener("click", async () => {
    if (!window.confirm("Lock and save this payroll run to Generated_Payroll?")) return;
    try {
      setNotice("Locking payroll run...");
      await PayrollStore.mutateTable({
        action: "appendRow",
        table: "Generated_Payroll",
        row: {
          TimeStamp: new Date().toISOString(),
          SSID: "DRAFT",
          actionBy: "Payroll Officer",
        },
        updatedBy: "Payroll Officer",
      });
      setNotice("Payroll run locked and saved.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to lock payroll run.");
    }
  });
}

void initPayrollGeneration();

import { initTheme } from "../../shared/theme.js";
initTheme();
