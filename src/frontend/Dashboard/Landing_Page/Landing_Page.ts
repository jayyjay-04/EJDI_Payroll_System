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

async function initLandingPage(): Promise<void> {
  const statEmployees = document.getElementById("statEmployees");
  const statEmployeesMeta = document.getElementById("statEmployeesMeta");
  const statAuditFlags = document.getElementById("statAuditFlags");
  const statEarnings = document.getElementById("statEarnings");
  const statNetPay = document.getElementById("statNetPay");
  const navNotice = document.getElementById("navNotice");
  const setNotice = (message: string): void => {
    if (navNotice) navNotice.textContent = message;
  };

  setNotice("Loading dashboard data from Google Sheets...");

  let employees: EmployeeRow[] = [];
  let timeEntries: TimeEntryRow[] = [];
  let generated: GeneratedPayrollRow[] = [];
  let updates: UpdateRow[] = [];
  let logs: LogRow[] = [];

  try {
    const [empData, teData, gpData, updData, logData] = await Promise.all([
      PayrollStore.getTable<EmployeeRow>("Employees", {
        onRevalidated: (fresh) => {
          employees = fresh as EmployeeRow[];
        },
      }),
      PayrollStore.getTable<TimeEntryRow>("Time_Entries", {
        onRevalidated: (fresh) => {
          timeEntries = fresh as TimeEntryRow[];
        },
      }),
      PayrollStore.getTable<GeneratedPayrollRow>("Generated_Payroll", {
        onRevalidated: (fresh) => {
          generated = fresh as GeneratedPayrollRow[];
        },
      }),
      PayrollStore.getTable<UpdateRow>("Updates", {
        onRevalidated: (fresh) => {
          updates = fresh as UpdateRow[];
        },
      }),
      PayrollStore.getTable<LogRow>("Logs", {
        onRevalidated: (fresh) => {
          logs = fresh as LogRow[];
        },
      }),
    ]);
    employees = empData;
    timeEntries = teData;
    generated = gpData;
    updates = updData;
    logs = logData;
  } catch (err) {
    setNotice(err instanceof Error ? err.message : "Failed to load dashboard data.");
    return;
  }

  const activeCount = employees.filter((e) => String(e.Status ?? "").trim() === "Active").length;
  if (statEmployees) statEmployees.textContent = String(activeCount);
  if (statEmployeesMeta) statEmployeesMeta.textContent = `${employees.length} total roster`;

  const auditFlags = timeEntries.filter((t) => !t["Time Entry"]).length;
  if (statAuditFlags) statAuditFlags.textContent = String(auditFlags);

  if (statEarnings) statEarnings.textContent = php(0);
  if (statNetPay) statNetPay.textContent = php(0);

  setNotice(`Loaded ${activeCount} active employees, ${generated.length} payroll runs, ${logs.length} logs.`);
}

void initLandingPage();
