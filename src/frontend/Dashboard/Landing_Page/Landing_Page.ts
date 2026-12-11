import { PayrollStore } from "../../shared/store.js";
import { normalizeDate, normalizeTime24 } from "../../shared/dateUtils.js";
import { bindSortableHeaders, SortDirection, sortRows } from "../../shared/tableSort.js";
import { initTheme } from "../../shared/theme.js";

interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Base_Schedule?: string;
  Status: string;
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

interface CompensationRow {
  "Employee ID": number;
  Type: string;
  Description: string;
  Amount: number;
  Frequency?: string;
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

interface HolidayRow {
  Date: string;
  "Holiday Name"?: string;
  Type: string;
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

interface GeneratedPayrollRow {
  TimeStamp: string;
  SSID: string;
  Period?: string;
  NetPay?: number | string;
  actionBy: string;
}

interface DayRecord {
  date: string;
  punches: string[];
  isLeave: boolean;
  hasWork: boolean;
  isPresent: boolean;
  isIncomplete: boolean;
}

interface ScheduleWindow {
  startMinutes: number;
  endMinutes: number;
  overnight: boolean;
  graceMinutes: number;
}

interface EmployeePayrollResult {
  employeeId: number;
  basicDaily: number;
  daysPresent: number;
  grossBasic: number;
  lateUtMins: number;
  lateDeduction: number;
  holidayPremium: number;
  otPay: number;
  otherAllowances: number;
  otherDeductions: number;
  sss: number;
  philHealth: number;
  pagIbig: number;
  netPay: number;
  flags: number;
}

interface EngineContext {
  punchesByEmpDate: Map<number, Map<string, string[]>>;
  disputesByEmpDate: Map<number, Map<string, DisputeRow[]>>;
  templatesById: Map<string, ScheduleTemplateRow>;
  historyByEmp: Map<number, ScheduleHistoryRow[]>;
  breaksByEmp: Map<number, CustomBreakRow[]>;
  holidaysByDate: Map<string, HolidayRow[]>;
  compByEmp: Map<number, CompensationRow[]>;
  otByEmp: Map<number, OvertimeRow[]>;
  settings: SettingRow[];
  cutoffStart: string;
  cutoffEnd: string;
}

interface DemoStateOverlay {
  employees?: EmployeeRow[];
  timeEntries?: TimeEntryRow[];
  disputes?: DisputeRow[];
  compensation?: CompensationRow[];
  settings?: SettingRow[];
  overtime?: OvertimeRow[];
  holidays?: HolidayRow[];
  scheduleHistory?: ScheduleHistoryRow[];
  lockedRuns?: DemoLockedRun[];
}

interface DemoLockedRun {
  cutoffKey: string;
  lockedAt: string;
  netPay?: number;
}

interface CutoffSummaryRow {
  key: string;
  label: string;
  flags: number;
  net: number;
  stage: string;
  locked: boolean;
}

const ANTI_SPAM_MINUTES = 10;

/**
 * Standard shift used when no schedule template resolves for an employee:
 * 08:00-17:00 with lunch break 12:00-13:00 and afternoon break 15:00-15:20.
 */
const DEFAULT_SHIFT_WINDOW: ScheduleWindow = { startMinutes: 480, endMinutes: 1020, overnight: false, graceMinutes: 0 };
const DEFAULT_BREAK1_MINS = 60;
const DEFAULT_BREAK2_MINS = 20;
const DEMO_STATE_KEY = "ejdi_demo_state";
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";

const php = (n: number): string =>
  `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Rounds a monetary value to two decimal places.
 */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Reads any client-side demo state overlay saved in localStorage.
 */
function readDemoOverlay(): DemoStateOverlay {
  try {
    const raw = localStorage.getItem(DEMO_STATE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as DemoStateOverlay;
  } catch {
    return {};
  }
}

/**
 * Reads locked payroll runs persisted by Payroll_Generation in the demo state overlay.
 */
function readDemoLockedRuns(): DemoLockedRun[] {
  return readDemoOverlay().lockedRuns ?? [];
}

/**
 * Reads the active preview role from sessionStorage, defaulting to FINANCE.
 */
function getActiveRole(): "FINANCE" | "HR" {
  try {
    const raw = (sessionStorage.getItem(ROLE_STORAGE_KEY) || "FINANCE").toUpperCase();
    return raw === "HR" ? "HR" : "FINANCE";
  } catch {
    return "FINANCE";
  }
}

/**
 * Reads a numeric Settings parameter, falling back when the row or value is absent.
 */
function getSettingNumber(settings: SettingRow[], key: string, fallback: number): number {
  const row = settings.find((s) => String(s.Parameter).trim() === key);
  const value = row ? Number(row.Value) : NaN;
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Reads a statutory percentage rate from Settings, accepting both percent-point
 * values such as 12 and fractional values such as 0.12.
 */
function getPercentRate(settings: SettingRow[], key: string, fallbackPercent: number): number {
  const raw = getSettingNumber(settings, key, fallbackPercent);
  return raw > 0 && raw < 1 ? raw * 100 : raw;
}

/**
 * Adds or subtracts whole days from a YYYY-MM-DD date string.
 */
function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + delta);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns the weekday column name of the Schedules sheet for a date.
 */
function weekdayName(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return names[new Date(y, m - 1, d).getDay()];
}

/**
 * Converts an HH:mm:ss time string into total minutes since midnight.
 */
function timeToMinutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

/**
 * Converts one schedule-cell time token, including optional AM or PM markers,
 * into total minutes since midnight.
 */
function tokenToMinutes(hoursRaw: string, minutesRaw: string, periodRaw: string | undefined): number {
  let hours = Number(hoursRaw);
  const period = String(periodRaw ?? "").toUpperCase();
  if (period === "PM" && hours < 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours * 60 + Number(minutesRaw);
}

/**
 * Parses a Schedules day cell into a shift window, returning null for rest days.
 */
function parseScheduleCell(cell: unknown): { startMinutes: number; endMinutes: number; overnight: boolean } | null {
  const text = String(cell ?? "").trim();
  if (!text) return null;
  const upper = text.toUpperCase();
  if (upper.includes("REST") || upper.includes("DAY OFF") || /\bOFF\b/.test(upper) || upper.includes("NO WORK")) {
    return null;
  }
  const matches = Array.from(text.matchAll(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/gi));
  if (matches.length < 2) return null;
  const startMinutes = tokenToMinutes(matches[0][1], matches[0][2], matches[0][4]);
  let endMinutes = tokenToMinutes(matches[1][1], matches[1][2], matches[1][4]);
  if (!Number.isFinite(startMinutes) || !Number.isFinite(endMinutes)) return null;
  const overnight = endMinutes <= startMinutes;
  if (overnight) endMinutes += 1440;
  return { startMinutes, endMinutes, overnight };
}

/**
 * Checks whether a date falls inside an effective-from and effective-to window.
 */
function isWithinWindow(fromRaw: unknown, toRaw: unknown, dateStr: string): boolean {
  const from = normalizeDate(fromRaw ?? "");
  const to = normalizeDate(toRaw ?? "");
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}

/**
 * Builds the shift window for a template on a given date, or null on rest days.
 */
function windowFromTemplate(template: ScheduleTemplateRow, dateStr: string): ScheduleWindow | null {
  const cell = (template as unknown as Record<string, unknown>)[weekdayName(dateStr)];
  const parsed = parseScheduleCell(cell);
  if (!parsed) return null;
  const grace = Number(template["Grace Period"] ?? 0);
  return { ...parsed, graceMinutes: Number.isFinite(grace) && grace > 0 ? grace : 0 };
}

/**
 * Resolves the active shift window for an employee on a date by checking
 * schedule history first, then the employee Base_Schedule template or range,
 * falling back to the standard 08:00-17:00 shift when no template resolves.
 */
function resolveScheduleWindow(
  emp: EmployeeRow,
  dateStr: string,
  templatesById: Map<string, ScheduleTemplateRow>,
  historyByEmp: Map<number, ScheduleHistoryRow[]>
): ScheduleWindow | null {
  const employeeId = emp["Employee ID"];
  const history = (historyByEmp.get(employeeId) ?? [])
    .filter((h) => isWithinWindow(h.Effective_From, h.Effective_To, dateStr))
    .sort((a, b) => normalizeDate(b.Effective_From).localeCompare(normalizeDate(a.Effective_From)));
  for (const row of history) {
    const template = templatesById.get(String(row["Schedule ID"] ?? "").trim());
    if (template) return windowFromTemplate(template, dateStr);
  }
  const base = String(emp.Base_Schedule ?? "").trim();
  const baseTemplate = templatesById.get(base);
  if (baseTemplate) return windowFromTemplate(baseTemplate, dateStr);
  const direct = parseScheduleCell(base);
  if (direct) return { ...direct, graceMinutes: 0 };
  return DEFAULT_SHIFT_WINDOW;
}

/**
 * Resolves the active custom break allowances for an employee on a date.
 */
function resolveCustomBreak(
  employeeId: number,
  dateStr: string,
  breaksByEmp: Map<number, CustomBreakRow[]>
): { break1Mins: number; break2Mins: number } | null {
  const active = (breaksByEmp.get(employeeId) ?? [])
    .filter((b) => isWithinWindow(b.Effective_From, b.Effective_To, dateStr))
    .sort((a, b) => normalizeDate(b.Effective_From).localeCompare(normalizeDate(a.Effective_From)));
  const row = active[0];
  if (!row) return null;
  const break1 = Number(row["Break 1 Mins"] ?? 0);
  const break2 = Number(row["Break 2 Mins"] ?? 0);
  return {
    break1Mins: Number.isFinite(break1) && break1 > 0 ? break1 : 0,
    break2Mins: Number.isFinite(break2) && break2 > 0 ? break2 : 0,
  };
}

/**
 * Removes consecutive punches that fall inside the 10-minute anti-spam window
 * of the previously kept punch.
 */
function applyAntiSpamFilter(punches: string[]): string[] {
  const filtered: string[] = [];
  let lastMinutes: number | null = null;
  for (const punch of punches) {
    const minutes = timeToMinutes(punch);
    if (!Number.isFinite(minutes)) continue;
    if (lastMinutes !== null && minutes - lastMinutes < ANTI_SPAM_MINUTES) continue;
    filtered.push(punch);
    lastMinutes = minutes;
  }
  return filtered;
}

/**
 * Builds per-employee date indexes of raw punches and dispute rows.
 */
function buildEngineContext(
  timeEntries: TimeEntryRow[],
  disputes: DisputeRow[],
  templates: ScheduleTemplateRow[],
  history: ScheduleHistoryRow[],
  breaks: CustomBreakRow[],
  holidays: HolidayRow[],
  compensation: CompensationRow[],
  overtime: OvertimeRow[],
  settings: SettingRow[],
  cutoffStart: string,
  cutoffEnd: string
): EngineContext {
  const punchesByEmpDate = new Map<number, Map<string, string[]>>();
  for (const entry of timeEntries) {
    const employeeId = Number(entry["Employee ID"]);
    const date = normalizeDate(entry["Time Entry"]);
    if (!Number.isFinite(employeeId) || !date) continue;
    if (!punchesByEmpDate.has(employeeId)) punchesByEmpDate.set(employeeId, new Map());
    const byDate = punchesByEmpDate.get(employeeId)!;
    const bucket = byDate.get(date) ?? [];
    bucket.push(String(entry["Time Entry"] ?? ""));
    byDate.set(date, bucket);
  }

  const disputesByEmpDate = new Map<number, Map<string, DisputeRow[]>>();
  for (const row of disputes) {
    const employeeId = Number(row["Employee ID"]);
    const date = normalizeDate(row.Date);
    if (!Number.isFinite(employeeId) || !date) continue;
    if (!disputesByEmpDate.has(employeeId)) disputesByEmpDate.set(employeeId, new Map());
    const byDate = disputesByEmpDate.get(employeeId)!;
    const bucket = byDate.get(date) ?? [];
    bucket.push(row);
    byDate.set(date, bucket);
  }

  const holidaysByDate = new Map<string, HolidayRow[]>();
  for (const holiday of holidays) {
    const date = normalizeDate(holiday.Date);
    if (!date) continue;
    const bucket = holidaysByDate.get(date) ?? [];
    bucket.push(holiday);
    holidaysByDate.set(date, bucket);
  }

  const templatesById = new Map<string, ScheduleTemplateRow>();
  for (const template of templates) {
    templatesById.set(String(template["Schedule ID"] ?? "").trim(), template);
  }

  const historyByEmp = new Map<number, ScheduleHistoryRow[]>();
  for (const row of history) {
    const employeeId = Number(row["Employee ID"]);
    if (!Number.isFinite(employeeId)) continue;
    const bucket = historyByEmp.get(employeeId) ?? [];
    bucket.push(row);
    historyByEmp.set(employeeId, bucket);
  }

  const breaksByEmp = new Map<number, CustomBreakRow[]>();
  for (const row of breaks) {
    const employeeId = Number(row["Employee ID"]);
    if (!Number.isFinite(employeeId)) continue;
    const bucket = breaksByEmp.get(employeeId) ?? [];
    bucket.push(row);
    breaksByEmp.set(employeeId, bucket);
  }

  const compByEmp = new Map<number, CompensationRow[]>();
  for (const row of compensation) {
    const employeeId = Number(row["Employee ID"]);
    if (!Number.isFinite(employeeId)) continue;
    const bucket = compByEmp.get(employeeId) ?? [];
    bucket.push(row);
    compByEmp.set(employeeId, bucket);
  }

  const otByEmp = new Map<number, OvertimeRow[]>();
  for (const row of overtime) {
    const employeeId = Number(row["Employee ID"]);
    if (!Number.isFinite(employeeId)) continue;
    const bucket = otByEmp.get(employeeId) ?? [];
    bucket.push(row);
    otByEmp.set(employeeId, bucket);
  }

  return {
    punchesByEmpDate,
    disputesByEmpDate,
    templatesById,
    historyByEmp,
    breaksByEmp,
    holidaysByDate,
    compByEmp,
    otByEmp,
    settings,
    cutoffStart,
    cutoffEnd,
  };
}

/**
 * Resolves one employee-day punch record, preferring correction entries from
 * TimeEntry_Dispute over raw biometric punches when corrections exist.
 */
function getDayRecord(employeeId: number, dateStr: string, ctx: EngineContext): DayRecord {
  const disputeRows = ctx.disputesByEmpDate.get(employeeId)?.get(dateStr) ?? [];
  const isLeave = disputeRows.some((r) => String(r.Remarks ?? "").trim().toUpperCase() === "LEAVE");
  const hasCountedDispute = disputeRows.some((r) => {
    const remarks = String(r.Remarks ?? "").trim().toUpperCase();
    return remarks === "LEAVE" || remarks === "CORRECTION";
  });

  const correctionTimes: string[] = [];
  for (const row of disputeRows) {
    if (String(row.Remarks ?? "").trim().toUpperCase() !== "CORRECTION") continue;
    for (let i = 1; i <= 6; i++) {
      const value = (row as unknown as Record<string, unknown>)[`Time Entry ${i}`];
      if (value !== null && value !== undefined && String(value).trim() !== "") {
        correctionTimes.push(String(value));
      }
    }
  }

  const rawTimes = ctx.punchesByEmpDate.get(employeeId)?.get(dateStr) ?? [];
  const sourceTimes = correctionTimes.length > 0 ? correctionTimes : rawTimes;
  const normalized = sourceTimes
    .map((t) => normalizeTime24(t))
    .filter((t) => t.includes(":"))
    .sort();
  const punches = applyAntiSpamFilter(normalized);
  const hasWork = punches.length > 0 && !isLeave;

  return {
    date: dateStr,
    punches,
    isLeave,
    hasWork,
    isPresent: hasWork || isLeave || hasCountedDispute,
    isIncomplete: punches.length > 0 && !isLeave && punches.length % 2 === 1,
  };
}

/**
 * Checks whether a compensation description denotes Basic pay.
 */
function isBasicDescription(description: unknown): boolean {
  const text = String(description ?? "").toLowerCase();
  return text.includes("basic") || text.includes("salary");
}

/**
 * Computes late, undertime, and overbreak minutes for one worked day.
 */
function computeDayLateUtMins(emp: EmployeeRow, record: DayRecord, ctx: EngineContext): number {
  if (record.isLeave || !record.hasWork || record.punches.length === 0) return 0;
  const schedule = resolveScheduleWindow(emp, record.date, ctx.templatesById, ctx.historyByEmp);
  if (!schedule) return 0;

  const firstMinutes = timeToMinutes(record.punches[0]);
  const lastMinutes = timeToMinutes(record.punches[record.punches.length - 1]);
  let total = 0;
  total += Math.max(0, firstMinutes - (schedule.startMinutes + schedule.graceMinutes));
  if (!schedule.overnight) {
    total += Math.max(0, schedule.endMinutes - lastMinutes);
  }

  const customBreak = resolveCustomBreak(emp["Employee ID"], record.date, ctx.breaksByEmp) ?? {
    break1Mins: DEFAULT_BREAK1_MINS,
    break2Mins: DEFAULT_BREAK2_MINS,
  };
  const breakPairs: Array<{ outIndex: number; inIndex: number; allowed: number }> = [
    { outIndex: 1, inIndex: 2, allowed: customBreak.break1Mins },
    { outIndex: 3, inIndex: 4, allowed: customBreak.break2Mins },
  ];
  for (const pair of breakPairs) {
    const outTime = record.punches[pair.outIndex];
    const inTime = record.punches[pair.inIndex];
    if (!outTime || !inTime) continue;
    const duration = timeToMinutes(inTime) - timeToMinutes(outTime);
    if (duration > pair.allowed) total += duration - pair.allowed;
  }
  return total;
}

/**
 * Computes the 11 payroll fields for one active employee in a cutoff.
 */
function computeEmployeePayroll(emp: EmployeeRow, ctx: EngineContext): EmployeePayrollResult {
  const employeeId = emp["Employee ID"];
  const startDay = Number(ctx.cutoffStart.slice(8, 10));
  const isSecondCutoff = startDay >= 16;
  const comps = (ctx.compByEmp.get(employeeId) ?? []).filter((c) => {
    const effective = normalizeDate(c.Effective_Date ?? "");
    return effective === "" || effective <= ctx.cutoffEnd;
  });

  const basicDaily = round2(
    comps
      .filter((c) => String(c.Type ?? "").trim().toUpperCase() === "ADD" && isBasicDescription(c.Description))
      .reduce((sum, c) => {
        const amount = Number(c.Amount ?? 0);
        return sum + (Number.isFinite(amount) ? amount : 0);
      }, 0)
  );

  const dayRecords = new Map<string, DayRecord>();
  for (let date = ctx.cutoffStart; date <= ctx.cutoffEnd; date = addDays(date, 1)) {
    dayRecords.set(date, getDayRecord(employeeId, date, ctx));
  }
  const daysPresent = Array.from(dayRecords.values()).filter((r) => r.isPresent).length;
  const grossBasic = round2(basicDaily * daysPresent);

  let lateUtMins = 0;
  let flags = 0;
  for (const record of dayRecords.values()) {
    const dayMins = computeDayLateUtMins(emp, record, ctx);
    lateUtMins += dayMins;
    if (record.isIncomplete || dayMins > 0) flags += 1;
  }
  const minuteRate = basicDaily / 8 / 60;
  const lateDeduction = round2(lateUtMins * minuteRate);

  let holidayPremium = 0;
  for (const [date, holidayRows] of ctx.holidaysByDate) {
    if (date < ctx.cutoffStart || date > ctx.cutoffEnd) continue;
    const record = dayRecords.get(date) ?? getDayRecord(employeeId, date, ctx);
    for (const holiday of holidayRows) {
      const type = String(holiday.Type ?? "").trim().toUpperCase();
      if (type === "REGULAR") {
        if (record.hasWork) {
          holidayPremium += basicDaily;
        } else {
          const previous = getDayRecord(employeeId, addDays(date, -1), ctx);
          if (previous.isPresent) holidayPremium += basicDaily;
        }
      } else if (type === "SPECIAL" && record.hasWork) {
        holidayPremium += basicDaily * 0.3;
      }
    }
  }
  holidayPremium = round2(holidayPremium);

  const otHours = (ctx.otByEmp.get(employeeId) ?? [])
    .filter((o) => {
      const date = normalizeDate(o.Date);
      return date >= ctx.cutoffStart && date <= ctx.cutoffEnd;
    })
    .reduce((sum, o) => {
      const hours = Number(o.Hours ?? 0);
      return sum + (Number.isFinite(hours) ? hours : 0);
    }, 0);
  const otMultiplier = getSettingNumber(ctx.settings, "OT_Multiplier", 1.25);
  const otPay = round2(otHours * (basicDaily / 8) * otMultiplier);

  let otherAllowances = 0;
  let otherDeductions = 0;
  for (const comp of comps) {
    if (isBasicDescription(comp.Description)) continue;
    const amount = Number(comp.Amount ?? 0);
    if (!Number.isFinite(amount)) continue;
    const frequency = String(comp.Frequency ?? "").trim().toUpperCase();
    let multiplier = 0;
    if (frequency === "DAILY") {
      multiplier = daysPresent;
    } else if (frequency === "" || frequency === "PER PAY PERIOD") {
      multiplier = 1;
    } else if (frequency === "SECOND CUTOFF") {
      multiplier = isSecondCutoff ? 1 : 0;
    } else if (frequency === "MONTHLY") {
      multiplier = startDay === 1 ? 1 : 0;
    } else if (frequency === "ONCE") {
      const effective = normalizeDate(comp.Effective_Date ?? "");
      multiplier = effective >= ctx.cutoffStart && effective <= ctx.cutoffEnd ? 1 : 0;
    }
    if (multiplier === 0) continue;
    const type = String(comp.Type ?? "").trim().toUpperCase();
    if (type === "ADD") {
      otherAllowances += amount * multiplier;
    } else if (type === "DEDUCT" || type === "SUB") {
      otherDeductions += amount * multiplier;
    }
  }
  otherAllowances = round2(otherAllowances);
  otherDeductions = round2(otherDeductions);

  const sss = round2(grossBasic * (getPercentRate(ctx.settings, "SSS_Rate", 12) / 100));
  const philHealth = round2(grossBasic * (getPercentRate(ctx.settings, "PhilHealth_Rate", 5) / 100));
  const pagIbig = round2(grossBasic * (getPercentRate(ctx.settings, "PagIBIG_Rate", 2) / 100));

  const netPay = round2(
    grossBasic - lateDeduction + holidayPremium + otPay + otherAllowances - (sss + philHealth + pagIbig + otherDeductions)
  );

  return {
    employeeId,
    basicDaily,
    daysPresent,
    grossBasic,
    lateUtMins,
    lateDeduction,
    holidayPremium,
    otPay,
    otherAllowances,
    otherDeductions,
    sss,
    philHealth,
    pagIbig,
    netPay,
    flags,
  };
}

/**
 * Computes the semi-monthly cutoff key used by the dashboard selector.
 */
function getCutoffKey(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = d.getDate();
  if (day <= 15) return `${y}-${m}-01`;
  return `${y}-${m}-16`;
}

/**
 * Formats a cutoff key into its display label.
 */
function getCutoffLabel(key: string): string {
  const [y, m, d] = key.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mi = Number(m) - 1;
  if (d === "01") return `${months[mi]} 1 – 15, ${y}`;
  const lastDay = new Date(Number(y), mi + 1, 0).getDate();
  return `${months[mi]} 16 – ${lastDay}, ${y}`;
}

/**
 * Initializes the Payroll Dashboard, merges client-side demo state overlays,
 * binds cutoff and role controls, and renders KPIs, breakdown bars, and history.
 */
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
  const cycleSteps = document.getElementById("cycleSteps");
  const dashboardRoleBadge = document.getElementById("dashboardRoleBadge");

  let historySortKey: keyof CutoffSummaryRow = "key";
  let historySortDir: SortDirection = "desc";
  let explicitCutoff = "";

  const setNotice = (message: string): void => {
    if (navNotice) navNotice.textContent = message;
  };

  setNotice("Loading dashboard data...");

  let baseEmployees: EmployeeRow[] = [];
  let baseTimeEntries: TimeEntryRow[] = [];
  let baseDisputes: DisputeRow[] = [];
  let baseCompensation: CompensationRow[] = [];
  let baseSettings: SettingRow[] = [];
  let baseOvertime: OvertimeRow[] = [];
  let baseHolidays: HolidayRow[] = [];
  let templates: ScheduleTemplateRow[] = [];
  let baseScheduleHistory: ScheduleHistoryRow[] = [];
  let customBreaks: CustomBreakRow[] = [];
  let generated: GeneratedPayrollRow[] = [];
  let refreshDashboard: (() => void) | null = null;

  const settled = await Promise.allSettled([
      PayrollStore.getTable<EmployeeRow>("Employees", {
        onRevalidated: (f) => {
          baseEmployees = f as EmployeeRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<TimeEntryRow>("Time_Entries", {
        onRevalidated: (f) => {
          baseTimeEntries = f as TimeEntryRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", {
        onRevalidated: (f) => {
          baseDisputes = f as DisputeRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<CompensationRow>("Compensation", {
        onRevalidated: (f) => {
          baseCompensation = f as CompensationRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<SettingRow>("Settings", {
        onRevalidated: (f) => {
          baseSettings = f as SettingRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<OvertimeRow>("Overtime", {
        onRevalidated: (f) => {
          baseOvertime = f as OvertimeRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<HolidayRow>("Holidays", {
        onRevalidated: (f) => {
          baseHolidays = f as HolidayRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<ScheduleTemplateRow>("Schedules", {
        onRevalidated: (f) => {
          templates = f as ScheduleTemplateRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<ScheduleHistoryRow>("Schedule_History", {
        onRevalidated: (f) => {
          baseScheduleHistory = f as ScheduleHistoryRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<CustomBreakRow>("Custom_Breaks", {
        onRevalidated: (f) => {
          customBreaks = f as CustomBreakRow[];
          refreshDashboard?.();
        },
      }),
      PayrollStore.getTable<GeneratedPayrollRow>("Generated_Payroll", {
        onRevalidated: (f) => {
          generated = f as GeneratedPayrollRow[];
          refreshDashboard?.();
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
  const settledValue = <T>(result: PromiseSettledResult<T[]>, fallback: T[]): T[] =>
    result.status === "fulfilled" ? result.value : fallback;

  baseEmployees = settledValue(settled[0], []);
  baseTimeEntries = settledValue(settled[1], []);
  baseDisputes = settledValue(settled[2], []);
  baseCompensation = settledValue(settled[3], []);
  baseSettings = settledValue(settled[4], []);
  baseOvertime = settledValue(settled[5], []);
  baseHolidays = settledValue(settled[6], []);
  templates = settledValue(settled[7], []);
  baseScheduleHistory = settledValue(settled[8], []);
  customBreaks = settledValue(settled[9], []);
  generated = settledValue(settled[10], []);

  /**
   * Resolves effective tables by applying any client-side demo edits from localStorage.
   */
  function getMergedTables() {
    const overlay = readDemoOverlay();
    return {
      employees: overlay.employees ?? baseEmployees,
      timeEntries: overlay.timeEntries ?? baseTimeEntries,
      disputes: overlay.disputes ?? baseDisputes,
      compensation: overlay.compensation ?? baseCompensation,
      settings: overlay.settings ?? baseSettings,
      overtime: overlay.overtime ?? baseOvertime,
      holidays: overlay.holidays ?? baseHolidays,
      scheduleHistory: overlay.scheduleHistory ?? baseScheduleHistory,
    };
  }

  /**
   * Derives sorted cutoff keys from loaded time entries and current month boundaries.
   */
  function getAvailableCutoffs(timeEntries: TimeEntryRow[]): string[] {
    const cutoffSet = new Set<string>();
    for (const t of timeEntries) {
      const key = getCutoffKey(normalizeDate(t["Time Entry"]));
      if (key) cutoffSet.add(key);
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
  function computeForCutoff(key: string): {
    flags: number;
    gross: number;
    net: number;
    basic: number;
    holiday: number;
    ot: number;
    allowances: number;
    late: number;
    statutory: number;
    otherDeductions: number;
    daysPresent: number;
  } {
    const tables = getMergedTables();
    const activeEmployees = tables.employees.filter((e) => String(e.Status ?? "").trim() === "Active");
    const [y, m, d] = key.split("-");
    const startDay = d === "01" ? 1 : 16;
    const endDay = d === "01" ? 15 : new Date(Number(y), Number(m), 0).getDate();
    const cutoffStart = `${y}-${m}-${String(startDay).padStart(2, "0")}`;
    const cutoffEnd = `${y}-${m}-${String(endDay).padStart(2, "0")}`;

    const ctx = buildEngineContext(
      tables.timeEntries,
      tables.disputes,
      templates,
      tables.scheduleHistory,
      customBreaks,
      tables.holidays,
      tables.compensation,
      tables.overtime,
      tables.settings,
      cutoffStart,
      cutoffEnd
    );

    let flags = 0;
    let grossBasic = 0;
    let holidayPremium = 0;
    let otPay = 0;
    let otherAllowances = 0;
    let lateDeduction = 0;
    let statutory = 0;
    let otherDeductions = 0;
    let daysPresent = 0;
    let net = 0;

    for (const emp of activeEmployees) {
      const result = computeEmployeePayroll(emp, ctx);
      flags += result.flags;
      grossBasic += result.grossBasic;
      holidayPremium += result.holidayPremium;
      otPay += result.otPay;
      otherAllowances += result.otherAllowances;
      lateDeduction += result.lateDeduction;
      statutory += result.sss + result.philHealth + result.pagIbig;
      otherDeductions += result.otherDeductions;
      daysPresent += result.daysPresent;
      net += result.netPay;
    }

    const totals = {
      grossBasic: round2(grossBasic),
      holidayPremium: round2(holidayPremium),
      otPay: round2(otPay),
      otherAllowances: round2(otherAllowances),
      lateDeduction: round2(lateDeduction),
      statutory: round2(statutory),
      otherDeductions: round2(otherDeductions),
    };

    return {
      flags,
      gross: round2(totals.grossBasic + totals.holidayPremium + totals.otPay + totals.otherAllowances),
      net: round2(net),
      basic: totals.grossBasic,
      holiday: totals.holidayPremium,
      ot: totals.otPay,
      allowances: totals.otherAllowances,
      late: totals.lateDeduction,
      statutory: totals.statutory,
      otherDeductions: totals.otherDeductions,
      daysPresent,
    };
  }

  /**
   * Renders the computation breakdown with semantic monochrome progress bars.
   */
  function renderBreakdown(res: ReturnType<typeof computeForCutoff>): void {
    if (!breakdownList) return;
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
  function sheetLockedRunMap(): Map<string, number | null> {
    const map = new Map<string, number | null>();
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
        } else if (compact) {
          key = `${compact[1]}-${compact[2]}-${compact[3]}`;
        } else if (label) {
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
   * Resolves locked status for one cutoff from overlay runs, sheet SSID/Period parsing, then legacy month fallback.
   */
  function getLockedInfo(key: string): { locked: boolean; netPay?: number } {
    const demoRun = readDemoLockedRuns().find((r) => r.cutoffKey === key);
    if (demoRun) {
      return { locked: true, netPay: typeof demoRun.netPay === "number" ? demoRun.netPay : undefined };
    }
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
  function syncCycleSteps(locked: boolean, flags: number): void {
    if (!cycleSteps) return;
    const currentStep = locked ? 5 : flags > 0 ? 3 : 4;
    cycleSteps.querySelectorAll<HTMLElement>(".cycle-step").forEach((el) => {
      const step = Number(el.dataset.step || "0");
      el.classList.toggle("done", step < currentStep);
      el.classList.toggle("current", step === currentStep);
    });
  }

  /**
   * Renders the sortable Cut-off Audit & Run Status table combining sheet logs and overlay locked runs.
   */
  function renderAuditTable(cutoffs: string[]): void {
    const tbody = document.getElementById("cutoffHistoryBody");
    const table = document.getElementById("cutoffHistoryTable") as HTMLTableElement | null;
    if (!tbody) return;

    const rows: CutoffSummaryRow[] = cutoffs.map((c) => {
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

    const sortType = historySortKey === "flags" || historySortKey === "net" ? "number" : historySortKey === "key" ? "date" : "string";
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
      table.querySelectorAll<HTMLTableCellElement>("th[data-sort-key]").forEach((th) => {
        if (!th.querySelector(".sort-indicator")) {
          const indicator = document.createElement("span");
          indicator.className = "sort-indicator";
          indicator.textContent = "⇅";
          th.appendChild(indicator);
        }
      });
      bindSortableHeaders(table, (key, dir) => {
        historySortKey = key as keyof CutoffSummaryRow;
        historySortDir = dir;
        renderAuditTable(getAvailableCutoffs(getMergedTables().timeEntries));
      });
    }
  }

  /**
   * Updates the role indicator badge and status notice when FINANCE or HR is toggled.
   */
  function syncRoleBanner(): void {
    const role = getActiveRole();
    if (dashboardRoleBadge) {
      dashboardRoleBadge.textContent = role;
    }
  }

  /**
   * Recomputes and renders every dashboard panel for the selected cutoff.
   */
  function updateAll(key: string): void {
    const tables = getMergedTables();
    const activeEmployees = tables.employees.filter((e) => String(e.Status ?? "").trim() === "Active");
    const cutoffs = getAvailableCutoffs(tables.timeEntries);
    const res = computeForCutoff(key);

    if (statEmployees) statEmployees.textContent = String(activeEmployees.length);
    if (statEmployeesMeta) statEmployeesMeta.textContent = `${tables.employees.length} total roster`;
    if (statAuditFlags) statAuditFlags.textContent = String(res.flags);
    if (statEarnings) statEarnings.textContent = php(res.gross);
    if (statNetPay) statNetPay.textContent = php(res.net);
    if (enginePeriodLabel) enginePeriodLabel.textContent = getCutoffLabel(key);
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
   * When honorExplicit is set (Header periodchange), the explicitly picked cutoff stays
   * selected even if it has no time entries yet.
   */
  function syncCutoffSelect(honorExplicit = false): void {
    const tables = getMergedTables();
    const cutoffs = getAvailableCutoffs(tables.timeEntries);
    const cutoffSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
    if (!cutoffSelect) return;

    const isValidKey = (value: string): boolean => /^\d{4}-\d{2}-(01|16)$/.test(value);
    const explicit = honorExplicit && isValidKey(explicitCutoff) ? explicitCutoff : "";
    const optionKeys = explicit && !cutoffs.includes(explicit) ? [explicit, ...cutoffs] : cutoffs;

    let savedPeriod = "";
    try {
      savedPeriod = sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
    } catch {
      savedPeriod = "";
    }

    const current =
      explicit ||
      (savedPeriod && cutoffs.includes(savedPeriod) ? savedPeriod : "") ||
      (cutoffSelect.value && optionKeys.includes(cutoffSelect.value) ? cutoffSelect.value : "") ||
      optionKeys[0] ||
      "";

    cutoffSelect.innerHTML = optionKeys.map((c) => `<option value="${c}">${getCutoffLabel(c)}</option>`).join("");
    cutoffSelect.value = current;

    if (current) {
      try {
        sessionStorage.setItem(PERIOD_STORAGE_KEY, current);
      } catch {
        /* ignore */
      }
    }

    if (cutoffSelect.dataset.cutoffBound !== "true") {
      cutoffSelect.dataset.cutoffBound = "true";
      cutoffSelect.addEventListener("change", () => {
        explicitCutoff = cutoffSelect.value;
        try {
          sessionStorage.setItem(PERIOD_STORAGE_KEY, cutoffSelect.value);
        } catch {
          /* ignore */
        }
        updateAll(cutoffSelect.value);
      });
    }
  }

  document.addEventListener("headerready", () => {
    syncCutoffSelect();
    const cutoffSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
    if (cutoffSelect?.value) {
      updateAll(cutoffSelect.value);
    }
  });

  document.addEventListener("periodchange", (event) => {
    const detailPeriod = (event as CustomEvent<{ period?: string }>).detail?.period ?? "";
    explicitCutoff = /^\d{4}-\d{2}-(01|16)$/.test(detailPeriod) ? detailPeriod : explicitCutoff;
    syncCutoffSelect(true);
    const cutoffSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
    if (cutoffSelect?.value) {
      updateAll(cutoffSelect.value);
    }
  });

  document.addEventListener("rolechange", () => {
    syncRoleBanner();
    const tables = getMergedTables();
    const activeEmployees = tables.employees.filter((e) => String(e.Status ?? "").trim() === "Active");
    const role = getActiveRole();
    const roleHint = role === "HR" ? "HR Read-Only Preview active." : "FINANCE Full Control active.";
    setNotice(`Loaded ${activeEmployees.length} active employees — ${roleHint}`);
  });

  refreshDashboard = (): void => {
    const tables = getMergedTables();
    const cutoffs = getAvailableCutoffs(tables.timeEntries);
    const cutoffSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
    const key =
      explicitCutoff && /^\d{4}-\d{2}-(01|16)$/.test(explicitCutoff)
        ? explicitCutoff
        : cutoffSelect?.value && cutoffs.includes(cutoffSelect.value)
          ? cutoffSelect.value
          : cutoffs[0];
    if (key) updateAll(key);
  };

  syncCutoffSelect();

  const initialTables = getMergedTables();
  const initialCutoffs = getAvailableCutoffs(initialTables.timeEntries);
  const activeCount = initialTables.employees.filter((e) => String(e.Status ?? "").trim() === "Active").length;
  const cutoffSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
  const activeKey =
    cutoffSelect?.value && initialCutoffs.includes(cutoffSelect.value) ? cutoffSelect.value : initialCutoffs[0];

  if (activeKey) {
    updateAll(activeKey);
  }

  const roleHint = getActiveRole() === "HR" ? "HR Read-Only Preview active." : "FINANCE Full Control active.";
  setNotice(
    `Loaded ${activeCount} active employees across ${initialCutoffs.length} cutoff periods — ${roleHint}${
      failedTables.length > 0 ? ` Some tables failed to load: ${failedTables.join(", ")}.` : ""
    }`
  );
}

void initLandingPage();
initTheme();