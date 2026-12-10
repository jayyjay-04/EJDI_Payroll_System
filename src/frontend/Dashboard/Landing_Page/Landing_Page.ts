import { PayrollStore } from "../../shared/store.js";
import { formatEmployeeName, normalizeDate } from "../../shared/dateUtils.js";

interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Status: string;
}

interface TimeEntryRow {
  "Employee ID": number;
  "Time Entry": string;
}

interface CompensationRow {
  "Employee ID": number;
  Type: string;
  Description: string;
  Amount: number;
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

interface HolidayRow {
  Date: string;
  Type: string;
}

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

const php = (n: number): string =>
  `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function getCutoffKey(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = d.getDate();
  if (day <= 15) return `${y}-${m}-01`;
  const lastDay = new Date(y, d.getMonth() + 1, 0).getDate();
  return `${y}-${m}-16`;
}

function getCutoffLabel(key: string): string {
  const [y, m, d] = key.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mi = Number(m) - 1;
  if (d === "01") return `${months[mi]} 1 – 15, ${y}`;
  const lastDay = new Date(Number(y), mi + 1, 0).getDate();
  return `${months[mi]} 16 – ${lastDay}, ${y}`;
}

async function initLandingPage(): Promise<void> {
  const statEmployees = document.getElementById("statEmployees");
  const statEmployeesMeta = document.getElementById("statEmployeesMeta");
  const statAuditFlags = document.getElementById("statAuditFlags");
  const statEarnings = document.getElementById("statEarnings");
  const statNetPay = document.getElementById("statNetPay");
  const navNotice = document.getElementById("navNotice");
  const breakdownList = document.getElementById("breakdownList");
  const enginePeriodLabel = document.getElementById("enginePeriodLabel");
  const cycleSummaryText = document.getElementById("cycleSummaryText");
  const cutoffSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;

  const setNotice = (message: string): void => {
    if (navNotice) navNotice.textContent = message;
  };

  setNotice("Loading dashboard data from Google Sheets...");

  let employees: EmployeeRow[] = [];
  let timeEntries: TimeEntryRow[] = [];
  let compensation: CompensationRow[] = [];
  let settings: SettingRow[] = [];
  let overtime: OvertimeRow[] = [];
  let holidays: HolidayRow[] = [];
  let generated: GeneratedPayrollRow[] = [];

  try {
    const results = await Promise.all([
      PayrollStore.getTable<EmployeeRow>("Employees", { onRevalidated: (f) => { employees = f as EmployeeRow[]; } }),
      PayrollStore.getTable<TimeEntryRow>("Time_Entries", { onRevalidated: (f) => { timeEntries = f as TimeEntryRow[]; } }),
      PayrollStore.getTable<CompensationRow>("Compensation", { onRevalidated: (f) => { compensation = f as CompensationRow[]; } }),
      PayrollStore.getTable<SettingRow>("Settings", { onRevalidated: (f) => { settings = f as SettingRow[]; } }),
      PayrollStore.getTable<OvertimeRow>("Overtime", { onRevalidated: (f) => { overtime = f as OvertimeRow[]; } }),
      PayrollStore.getTable<HolidayRow>("Holidays", { onRevalidated: (f) => { holidays = f as HolidayRow[]; } }),
      PayrollStore.getTable<GeneratedPayrollRow>("Generated_Payroll", { onRevalidated: (f) => { generated = f as GeneratedPayrollRow[]; } }),
    ]);
    employees = results[0];
    timeEntries = results[1];
    compensation = results[2];
    settings = results[3];
    overtime = results[4];
    holidays = results[5];
    generated = results[6];
  } catch (err) {
    setNotice(err instanceof Error ? err.message : "Failed to load dashboard data.");
    return;
  }

  const activeEmployees = employees.filter((e) => String(e.Status ?? "").trim() === "Active");

  const cutoffSet = new Set<string>();
  for (const t of timeEntries) {
    const key = getCutoffKey(normalizeDate(t["Time Entry"]));
    if (key) cutoffSet.add(key);
  }
  const now = new Date();
  const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  cutoffSet.add(`${curMonth}-01`);
  cutoffSet.add(`${curMonth}-16`);
  const cutoffs = Array.from(cutoffSet).sort().reverse();

  if (cutoffSelect) {
    cutoffSelect.innerHTML = cutoffs.map((c) => `<option value="${c}">${getCutoffLabel(c)}</option>`).join("");
  }

  const lockedPeriods = new Set(generated.map((g) => normalizeDate(g.TimeStamp).slice(0, 7)));

  function computeForCutoff(key: string): { flags: number; gross: number; net: number; basic: number; holiday: number; ot: number; allowances: number; late: number; statutory: number } {
    const [y, m, d] = key.split("-");
    const startDay = d === "01" ? 1 : 16;
    const endDay = d === "01" ? 15 : new Date(Number(y), Number(m), 0).getDate();

    const sssRate = Number(settings.find((s) => s.Parameter === "SSS_Rate")?.Value ?? 0.12);
    const phRate = Number(settings.find((s) => s.Parameter === "PhilHealth_Rate")?.Value ?? 0.05);
    const piRate = Number(settings.find((s) => s.Parameter === "PagIBIG_Rate")?.Value ?? 0.02);
    const otMult = Number(settings.find((s) => s.Parameter === "OT_Multiplier")?.Value ?? 1.25);

    const compByEmp = new Map<number, CompensationRow[]>();
    for (const c of compensation) {
      if (!compByEmp.has(c["Employee ID"])) compByEmp.set(c["Employee ID"], []);
      compByEmp.get(c["Employee ID"])!.push(c);
    }

    let flags = 0;
    for (const t of timeEntries) {
      const nd = normalizeDate(t["Time Entry"]);
      if (!nd.startsWith(`${y}-${m}`)) continue;
      const day = Number(nd.slice(8, 10));
      if (day < startDay || day > endDay) continue;
      if (!t["Time Entry"]) flags++;
    }

    let basic = 0;
    let holiday = 0;
    let ot = 0;
    let allowances = 0;
    let late = 0;
    let statutory = 0;
    let gross = 0;
    let net = 0;

    for (const emp of activeEmployees) {
      const id = emp["Employee ID"];
      const comps = compByEmp.get(id) ?? [];
      let empBasic = 0;
      let empAllow = 0;
      for (const c of comps) {
        if (String(c.Type ?? "").toUpperCase() !== "ADD") continue;
        const desc = String(c.Description ?? "").toLowerCase();
        if (desc.includes("basic") || desc.includes("salary")) empBasic += Number(c.Amount ?? 0);
        else empAllow += Number(c.Amount ?? 0);
      }
      if (empBasic === 0 && comps.length > 0) {
        empBasic = comps.filter((c) => String(c.Type ?? "").toUpperCase() === "ADD").reduce((s, c) => s + Number(c.Amount ?? 0), 0);
        empAllow = 0;
      }
      const dailyBasic = empBasic > 0 ? empBasic / 22 : 0;
      const empOt = overtime.filter((o) => o["Employee ID"] === id).reduce((s, o) => s + Number(o.Hours ?? 0), 0);
      const otPay = empOt * (dailyBasic / 8) * otMult;
      const empStat = empBasic * sssRate + empBasic * phRate + empBasic * piRate;
      basic += empBasic;
      allowances += empAllow;
      ot += otPay;
      statutory += empStat;
      gross += empBasic + empAllow + otPay;
      net += empBasic + empAllow + otPay - empStat;
    }

    return { flags, gross, net, basic, holiday, ot, allowances, late, statutory };
  }

  function renderBreakdown(res: ReturnType<typeof computeForCutoff>): void {
    if (!breakdownList) return;
    const items = [
      { label: "Gross Basic Pay", value: res.basic, bar: 100 },
      { label: "Holiday Premiums", value: res.holiday, bar: 30 },
      { label: "Approved Overtime", value: res.ot, bar: 20 },
      { label: "Allowances & Additions", value: res.allowances, bar: 25 },
      { label: "Late / UT / Overbreak Deductions", value: res.late, bar: 5 },
      { label: "Statutory Deductions (SSS, PhilHealth, Pag-IBIG)", value: res.statutory, bar: 15 },
      { label: "Estimated Net Pay", value: res.net, bar: 85 },
    ];
    breakdownList.innerHTML = items
      .map(
        (it) => `
        <div class="breakdown-item">
          <div class="breakdown-label">${it.label}</div>
          <div class="breakdown-bar"><div class="breakdown-fill" style="width:${it.bar}%"></div></div>
          <div class="breakdown-value">${php(it.value)}</div>
        </div>`
      )
      .join("");
  }

  function renderAuditTable(): void {
    const tbody = document.querySelector<HTMLTableSectionElement>(".dashboard-grid .table-wrap tbody");
    if (!tbody) return;
    tbody.innerHTML = cutoffs
      .map((c) => {
        const res = computeForCutoff(c);
        const periodKey = c.slice(0, 7);
        const locked = lockedPeriods.has(periodKey);
        const badge = locked ? '<span class="status-pill status-done">LOCKED</span>' : (res.flags > 0 ? '<span class="status-pill">DTR AUDIT</span>' : '<span class="status-pill">DRAFT</span>');
        return `<tr><td>${getCutoffLabel(c)}</td><td>${res.flags} Flags</td><td>${php(res.net)}</td><td>${badge}</td></tr>`;
      })
      .join("");
  }

  function updateAll(key: string): void {
    const res = computeForCutoff(key);
    if (statEmployees) statEmployees.textContent = String(activeEmployees.length);
    if (statEmployeesMeta) statEmployeesMeta.textContent = `${employees.length} total roster`;
    if (statAuditFlags) statAuditFlags.textContent = String(res.flags);
    if (statEarnings) statEarnings.textContent = php(res.gross);
    if (statNetPay) statNetPay.textContent = php(res.net);
    if (enginePeriodLabel) enginePeriodLabel.textContent = getCutoffLabel(key);
    if (cycleSummaryText) cycleSummaryText.textContent = `Payroll cycle overview for ${getCutoffLabel(key)}.`;
    renderBreakdown(res);
    renderAuditTable();
  }

  if (cutoffSelect) {
    cutoffSelect.addEventListener("change", () => updateAll(cutoffSelect.value));
  }

  if (cutoffs.length > 0) {
    updateAll(cutoffs[0]);
    if (cutoffSelect) cutoffSelect.value = cutoffs[0];
  }

  setNotice(`Loaded ${activeEmployees.length} active employees across ${cutoffs.length} cutoff periods.`);
}

void initLandingPage();

import { initTheme } from "../../shared/theme.js";
initTheme();
