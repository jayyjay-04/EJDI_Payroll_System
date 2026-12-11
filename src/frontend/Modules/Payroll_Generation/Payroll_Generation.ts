import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders, SortDirection, SortType } from "../../shared/tableSort.js";
import {
  formatEmployeeName,
  normalizeComponentType,
  normalizeDate,
  normalizeTime24,
  normalizeTimestamp,
} from "../../shared/dateUtils.js";
import { initTheme } from "../../shared/theme.js";

interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Base_Schedule?: string;
  Status: string;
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
  Remarks?: string;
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

interface ScheduleWindow {
  startMinutes: number;
  endMinutes: number;
  overnight: boolean;
  graceMinutes: number;
}

interface DemoStateOverlay {
  employees?: EmployeeRow[];
  compensation?: CompensationRow[];
  timeEntries?: TimeEntryRow[];
  disputes?: DisputeRow[];
  overtime?: OvertimeRow[];
  lockedRuns?: LockedPayrollRun[];
}

interface LockedPayrollRun {
  cutoffKey: string;
  cutoffLabel: string;
  timeStamp: string;
  actionBy: string;
  employeeCount: number;
  grossEarnings: number;
  totalDeductions: number;
  netPay: number;
  rows: DraftDisplayRow[];
}

interface DraftRow {
  employeeId: number;
  name: string;
  days: number;
  scheduledDays: number;
  basic: number;
  holidayPay: number;
  otPay: number;
  holidayOt: number;
  allowances: number;
  sss: number;
  philhealth: number;
  pagibig: number;
  lateUtOverbreakMins: number;
  dtrMinuteDeduction: number;
  otherDeductions: number;
  dtrDeduction: number;
}

interface DraftDisplayRow extends DraftRow {
  statutory: number;
  net: number;
}

const ANTI_SPAM_MINUTES = 10;
const SLOT_COUNT = 6;
const DEFAULT_BREAK1_MINS = 60;
const DEFAULT_BREAK2_MINS = 20;
const STANDARD_WORK_DAYS_PER_MONTH = 22;
const DEMO_STATE_KEY = "ejdi_demo_state";
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
const LEGACY_ROLE_STORAGE_KEY = "ejdi_role";

const DEFAULT_SHIFT_WINDOW: ScheduleWindow = {
  startMinutes: 480,
  endMinutes: 1020,
  overnight: false,
  graceMinutes: 0,
};

const php = (n: number): string =>
  `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getSetting(settings: SettingRow[], key: string, fallback: number): number {
  const row = settings.find((s) => String(s.Parameter).trim() === key);
  const v = row ? Number(row.Value) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Reads a statutory percentage rate from Settings as a fraction, normalizing
 * whole-number percentages (12, 5, 2) into decimals (0.12, 0.05, 0.02).
 */
function getRateSetting(settings: SettingRow[], key: string, fallback: number): number {
  const raw = getSetting(settings, key, fallback);
  const value = Number.isFinite(raw) ? raw : fallback;
  return value > 1 ? value / 100 : value;
}

function to24h(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?$/i.test(text)) return normalizeTime24(text);
  return normalizeTime24(normalizeTimestamp(text));
}

function timeToMinutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

function tokenToMinutes(hoursRaw: string, minutesRaw: string, periodRaw: string | undefined): number {
  let hours = Number(hoursRaw);
  const period = String(periodRaw ?? "").toUpperCase();
  if (period === "PM" && hours < 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours * 60 + Number(minutesRaw);
}

function parseScheduleCell(
  cell: unknown
): { startMinutes: number; endMinutes: number; overnight: boolean } | null {
  const text = String(cell ?? "").trim();
  if (!text) return null;
  const upper = text.toUpperCase();
  if (
    upper.includes("REST") ||
    upper.includes("DAY OFF") ||
    /\bOFF\b/.test(upper) ||
    upper.includes("NO WORK")
  ) {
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

function isWithinWindow(fromRaw: unknown, toRaw: unknown, dateStr: string): boolean {
  const from = normalizeDate(fromRaw ?? "");
  const to = normalizeDate(toRaw ?? "");
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}

function weekdayName(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return names[new Date(y, m - 1, d).getDay()];
}

function windowFromTemplate(template: ScheduleTemplateRow, dateStr: string): ScheduleWindow | null {
  const cell = (template as unknown as Record<string, unknown>)[weekdayName(dateStr)];
  const parsed = parseScheduleCell(cell);
  if (!parsed) return null;
  const grace = Number(template["Grace Period"] ?? 0);
  return { ...parsed, graceMinutes: Number.isFinite(grace) && grace > 0 ? grace : 0 };
}

function resolveScheduleWindow(
  emp: EmployeeRow,
  dateStr: string,
  templatesById: Map<string, ScheduleTemplateRow>,
  historyByEmp: Map<number, ScheduleHistoryRow[]>
): ScheduleWindow | null {
  const employeeId = Number(emp["Employee ID"]);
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

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + delta);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function getCutoffRange(key: string): { start: string; end: string } {
  const [y, m, d] = key.split("-");
  const startDay = d === "01" ? 1 : 16;
  const endDay = d === "01" ? 15 : new Date(Number(y), Number(m), 0).getDate();
  return {
    start: `${y}-${m}-${String(startDay).padStart(2, "0")}`,
    end: `${y}-${m}-${String(endDay).padStart(2, "0")}`,
  };
}

function getCurrentCutoffKey(): string {
  const today = normalizeDate(new Date());
  const day = Number(today.slice(8, 10));
  return day <= 15 ? `${today.slice(0, 7)}-01` : `${today.slice(0, 7)}-16`;
}

function getCutoffLabel(key: string): string {
  const [y, m, d] = key.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mi = Number(m) - 1;
  if (d === "01") return `${months[mi]} 1 – 15, ${y}`;
  const lastDay = new Date(Number(y), mi + 1, 0).getDate();
  return `${months[mi]} 16 – ${lastDay}, ${y}`;
}

function getActiveRole(): "FINANCE" | "HR" {
  try {
    const raw = (
      sessionStorage.getItem(ROLE_STORAGE_KEY) ||
      sessionStorage.getItem(LEGACY_ROLE_STORAGE_KEY) ||
      "FINANCE"
    ).toUpperCase();
    return raw === "HR" ? "HR" : "FINANCE";
  } catch {
    return "FINANCE";
  }
}

function readDemoOverlay(): DemoStateOverlay {
  try {
    const raw = localStorage.getItem(DEMO_STATE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as DemoStateOverlay;
  } catch {
    return {};
  }
}

function writeDemoOverlay(patch: DemoStateOverlay): void {
  try {
    const existing = readDemoOverlay();
    localStorage.setItem(DEMO_STATE_KEY, JSON.stringify({ ...existing, ...patch }));
  } catch {
    return;
  }
}

function computeDraft(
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
  cutoffStart: string,
  cutoffEnd: string
): DraftRow[] {
  const sssRate = getRateSetting(settings, "SSS_Rate", 0.12);
  const phRate = getRateSetting(settings, "PhilHealth_Rate", 0.05);
  const piRate = getRateSetting(settings, "PagIBIG_Rate", 0.02);
  const otMult = getSetting(settings, "OT_Multiplier", 1.25);
  const regHolidayPrem = getSetting(settings, "Regular_Holiday_Rate", 1.0);
  const specHolidayPrem = getSetting(settings, "Special_Holiday_Rate", 0.3);
  const isFirstCutoff = cutoffStart.endsWith("-01");

  const templatesById = new Map<string, ScheduleTemplateRow>();
  for (const t of templates) {
    templatesById.set(String(t["Schedule ID"] ?? "").trim(), t);
  }

  const historyByEmp = new Map<number, ScheduleHistoryRow[]>();
  for (const h of history) {
    const id = Number(h["Employee ID"]);
    if (!Number.isFinite(id)) continue;
    const list = historyByEmp.get(id) ?? [];
    list.push(h);
    historyByEmp.set(id, list);
  }

  const breaksByEmp = new Map<number, CustomBreakRow[]>();
  for (const b of breaks) {
    const id = Number(b["Employee ID"]);
    if (!Number.isFinite(id)) continue;
    const list = breaksByEmp.get(id) ?? [];
    list.push(b);
    breaksByEmp.set(id, list);
  }

  const holidayByDate = new Map<string, HolidayRow>();
  for (const hol of holidays) {
    const date = normalizeDate(hol.Date);
    if (date) holidayByDate.set(date, hol);
  }

  const punchesByEmpDate = new Map<number, Map<string, string[]>>();
  for (const entry of timeEntries) {
    const id = Number(entry["Employee ID"]);
    const date = normalizeDate(entry["Time Entry"]);
    if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd) continue;
    if (!punchesByEmpDate.has(id)) punchesByEmpDate.set(id, new Map());
    const byDate = punchesByEmpDate.get(id)!;
    const list = byDate.get(date) ?? [];
    list.push(String(entry["Time Entry"] ?? ""));
    byDate.set(date, list);
  }

  const disputesByEmpDate = new Map<number, Map<string, DisputeRow[]>>();
  for (const disp of disputes) {
    const id = Number(disp["Employee ID"]);
    const date = normalizeDate(disp.Date);
    if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd) continue;
    if (!disputesByEmpDate.has(id)) disputesByEmpDate.set(id, new Map());
    const byDate = disputesByEmpDate.get(id)!;
    const list = byDate.get(date) ?? [];
    list.push(disp);
    byDate.set(date, list);
  }

  const compByEmp = new Map<number, CompensationRow[]>();
  for (const c of compensation) {
    const id = Number(c["Employee ID"]);
    if (!Number.isFinite(id)) continue;
    if (!compByEmp.has(id)) compByEmp.set(id, []);
    compByEmp.get(id)!.push(c);
  }

  const otByEmp = new Map<number, number>();
  for (const o of overtime) {
    const id = Number(o["Employee ID"]);
    const date = normalizeDate(o.Date);
    if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd) continue;
    const hrs = Number(o.Hours ?? 0);
    if (Number.isFinite(hrs) && hrs > 0) {
      otByEmp.set(id, (otByEmp.get(id) ?? 0) + hrs);
    }
  }

  const active = employees.filter((e) => String(e.Status ?? "").trim() === "Active");
  const rows: DraftRow[] = [];

  for (const emp of active) {
    const id = Number(emp["Employee ID"]);
    const comps = compByEmp.get(id) ?? [];

    let monthlyBasic = 0;
    let semiMonthlyBasic = 0;
    let dailyBasic = 0;
    let periodAllowances = 0;
    let dailyAllowanceRate = 0;
    let otherDeductions = 0;
    let dailyDeductionRate = 0;

    for (const c of comps) {
      const amt = Number(c.Amount ?? 0);
      if (!Number.isFinite(amt) || amt === 0) continue;
      const desc = String(c.Description ?? "").toLowerCase();
      const freq = String(c.Frequency ?? "").trim().toLowerCase();
      const type = normalizeComponentType(c.Type);

      const effDate = normalizeDate(c.Effective_Date ?? "");
      if (effDate && effDate > cutoffEnd) continue;
      if (freq.includes("first") && !isFirstCutoff) continue;
      if (freq.includes("second") && isFirstCutoff) continue;

      const periodFactor =
        freq === "" || freq.includes("semi") || freq.includes("cutoff") || freq.includes("per pay")
          ? 1
          : freq.includes("daily")
            ? 0
            : 0.5;

      if (type === "DEDUCT") {
        if (freq.includes("daily")) dailyDeductionRate += amt;
        else otherDeductions += amt * periodFactor;
        continue;
      }

      if (desc.includes("basic") || desc.includes("salary")) {
        const isDailyBasic =
          freq.includes("daily") || (!freq.includes("semi") && !freq.includes("month") && amt < 3000);
        if (isDailyBasic) dailyBasic += amt;
        else if (freq.includes("semi") || freq.includes("cutoff")) semiMonthlyBasic += amt;
        else monthlyBasic += amt;
      } else if (freq.includes("daily")) {
        dailyAllowanceRate += amt;
      } else {
        periodAllowances += amt * periodFactor;
      }
    }

    if (monthlyBasic === 0 && semiMonthlyBasic === 0 && dailyBasic === 0 && comps.length > 0) {
      let fallbackMonthly = 0;
      for (const c of comps) {
        if (normalizeComponentType(c.Type) !== "ADD") continue;
        const amt = Number(c.Amount ?? 0);
        if (!Number.isFinite(amt) || amt === 0) continue;
        const freq = String(c.Frequency ?? "").trim().toLowerCase();
        if (amt < 3000 && !freq.includes("semi") && !freq.includes("month")) {
          dailyBasic += amt;
        } else {
          fallbackMonthly += amt;
        }
      }
      monthlyBasic = fallbackMonthly;
      periodAllowances = 0;
    }

    let scheduledDays = 0;
    let workedDays = 0;
    let totalPenaltyMins = 0;
    let holidayFactorTotal = 0;
    let prevWorked = false;

    for (let date = cutoffStart; date <= cutoffEnd; date = addDays(date, 1)) {
      const schedule = resolveScheduleWindow(emp, date, templatesById, historyByEmp);
      const dayDisputes = disputesByEmpDate.get(id)?.get(date) ?? [];
      const isLeave = dayDisputes.some(
        (r) => String(r.Remarks ?? "").trim().toUpperCase() === "LEAVE"
      );
      const correctionRows = dayDisputes.filter(
        (r) => String(r.Remarks ?? "").trim().toUpperCase() === "CORRECTION"
      );

      const correctionTimes: string[] = [];
      for (const row of correctionRows) {
        for (let i = 1; i <= SLOT_COUNT; i++) {
          const val = (row as unknown as Record<string, unknown>)[`Time Entry ${i}`];
          if (val !== null && val !== undefined && String(val).trim() !== "") {
            correctionTimes.push(String(val));
          }
        }
      }

      const rawTimes = punchesByEmpDate.get(id)?.get(date) ?? [];
      const sourceTimes = correctionTimes.length > 0 ? correctionTimes : rawTimes;
      const punches = applyAntiSpamFilter(
        sourceTimes.map(to24h).filter((t) => t.includes(":")).sort()
      ).slice(0, SLOT_COUNT);

      if (schedule) scheduledDays += 1;
      const isWorked = isLeave || punches.length > 0;
      if (isWorked) workedDays += 1;

      if (schedule && !isLeave && punches.length > 0) {
        const lateMins = Math.max(
          0,
          timeToMinutes(punches[0]) - (schedule.startMinutes + schedule.graceMinutes)
        );
        let undertimeMins = 0;
        if (!schedule.overnight) {
          undertimeMins = Math.max(
            0,
            schedule.endMinutes - timeToMinutes(punches[punches.length - 1])
          );
        }

        const customBreak = resolveCustomBreak(id, date, breaksByEmp) ?? {
          break1Mins: DEFAULT_BREAK1_MINS,
          break2Mins: DEFAULT_BREAK2_MINS,
        };
        let overbreakMins = 0;
        const breakPairs = [
          { outIndex: 1, inIndex: 2, allowed: customBreak.break1Mins },
          { outIndex: 3, inIndex: 4, allowed: customBreak.break2Mins },
        ];
        for (const pair of breakPairs) {
          const outPunch = punches[pair.outIndex];
          const inPunch = punches[pair.inIndex];
          if (outPunch === undefined || inPunch === undefined) continue;
          const over = timeToMinutes(inPunch) - timeToMinutes(outPunch) - pair.allowed;
          if (over > 0) overbreakMins += over;
        }

        totalPenaltyMins += lateMins + undertimeMins + overbreakMins;
      }

      const holiday = holidayByDate.get(date);
      if (holiday) {
        const holType = String(holiday.Type ?? "").trim().toLowerCase();
        if (holType.includes("regular")) {
          if (punches.length > 0 && !isLeave) holidayFactorTotal += regHolidayPrem;
          else if (prevWorked) holidayFactorTotal += regHolidayPrem;
        } else if (holType.includes("special") && punches.length > 0 && !isLeave) {
          holidayFactorTotal += specHolidayPrem;
        }
      }
      prevWorked = isWorked;
    }

    const fullCutoffBasic =
      semiMonthlyBasic > 0
        ? semiMonthlyBasic
        : monthlyBasic > 0
          ? monthlyBasic / 2
          : dailyBasic * scheduledDays;

    const effectiveDailyRate =
      dailyBasic > 0
        ? dailyBasic
        : monthlyBasic > 0
          ? monthlyBasic / STANDARD_WORK_DAYS_PER_MONTH
          : scheduledDays > 0
            ? fullCutoffBasic / scheduledDays
            : 0;

    const attendanceRatio =
      scheduledDays > 0 ? Math.min(1, workedDays / scheduledDays) : workedDays > 0 ? 1 : 0;

    const basic =
      dailyBasic > 0 ? dailyBasic * workedDays : fullCutoffBasic * attendanceRatio;

    const hourlyRate = effectiveDailyRate / 8;
    const otHours = otByEmp.get(id) ?? 0;
    const otPay = otHours * hourlyRate * otMult;
    const holidayPay = holidayFactorTotal * effectiveDailyRate;
    const dtrMinuteDeduction = totalPenaltyMins * (hourlyRate / 60);

    const roundedBasic = round2(basic);
    const roundedHoliday = round2(holidayPay);
    const roundedOt = round2(otPay);
    const roundedAllowances = round2(periodAllowances + dailyAllowanceRate * workedDays);
    const roundedDtrMinDed = round2(dtrMinuteDeduction);
    const roundedOtherDed = round2(otherDeductions + dailyDeductionRate * workedDays);

    rows.push({
      employeeId: id,
      name: formatEmployeeName(emp.Name) || String(id),
      days: workedDays,
      scheduledDays,
      basic: roundedBasic,
      holidayPay: roundedHoliday,
      otPay: roundedOt,
      holidayOt: round2(roundedHoliday + roundedOt),
      allowances: roundedAllowances,
      sss: round2(roundedBasic * sssRate),
      philhealth: round2(roundedBasic * phRate),
      pagibig: round2(roundedBasic * piRate),
      lateUtOverbreakMins: totalPenaltyMins,
      dtrMinuteDeduction: roundedDtrMinDed,
      otherDeductions: roundedOtherDed,
      dtrDeduction: round2(roundedDtrMinDed + roundedOtherDed),
    });
  }

  return rows;
}

async function initPayrollGeneration(): Promise<void> {
  const notice = document.getElementById("payrollGenNotice");
  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };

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
  let draft: DraftRow[] = [];

  let cutoffKey = getCurrentCutoffKey();
  let range = getCutoffRange(cutoffKey);
  let cutoffStart = range.start;
  let cutoffEnd = range.end;

  let sortKey = "employeeId";
  let sortDir: SortDirection = "asc";
  let currentPage = 1;
  let pageSize = 10;

  const isStatEnabled = (id: string): boolean =>
    (document.getElementById(id) as HTMLInputElement | null)?.checked ?? true;

  const toDisplayRows = (rows: DraftRow[]): DraftDisplayRow[] => {
    const useSss = isStatEnabled("toggleSSS");
    const usePh = isStatEnabled("togglePhilHealth");
    const usePi = isStatEnabled("togglePagIBIG");
    return rows.map((row) => {
      const statutory = round2(
        (useSss ? row.sss : 0) + (usePh ? row.philhealth : 0) + (usePi ? row.pagibig : 0)
      );
      const net = round2(row.basic + row.holidayOt + row.allowances - statutory - row.dtrDeduction);
      return { ...row, statutory, net };
    });
  };

  const updateToggleLabels = (): void => {
    const sssPct = (getRateSetting(settings, "SSS_Rate", 0.12) * 100).toFixed(1);
    const phPct = (getRateSetting(settings, "PhilHealth_Rate", 0.05) * 100).toFixed(1);
    const piPct = (getRateSetting(settings, "PagIBIG_Rate", 0.02) * 100).toFixed(1);
    const sssEl = document.getElementById("labelSSS");
    const phEl = document.getElementById("labelPhilHealth");
    const piEl = document.getElementById("labelPagIBIG");
    if (sssEl) sssEl.textContent = `(${sssPct}%)`;
    if (phEl) phEl.textContent = `(${phPct}%)`;
    if (piEl) piEl.textContent = `(${piPct}%)`;
  };

  const populateKpis = (displayRows: DraftDisplayRow[]): void => {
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

    if (activeEl) activeEl.textContent = String(displayRows.length);
    if (grossEl) grossEl.textContent = php(round2(gross));
    if (dedEl) dedEl.textContent = php(round2(deductions));
    if (dedSubEl) {
      dedSubEl.textContent = `Stat. ${php(round2(statTotal))} · DTR/Loans ${php(round2(dtrTotal))}`;
    }
    if (netEl) netEl.textContent = php(round2(net));
    if (badgeEl) badgeEl.textContent = getCutoffLabel(cutoffKey);
  };

  const renderRegister = (displayRows: DraftDisplayRow[]): void => {
    const tbody = document.getElementById("payrollRegisterBody");
    if (!tbody) return;

    const search = ((document.getElementById("payrollSearch") as HTMLInputElement | null)?.value || "")
      .trim()
      .toLowerCase();

    const filtered = search
      ? displayRows.filter(
          (r) => String(r.employeeId).includes(search) || r.name.toLowerCase().includes(search)
        )
      : displayRows;

    const sortType: SortType = sortKey === "name" ? "string" : "number";
    const sorted = sortRows(
      filtered,
      (row) => (row as unknown as Record<string, string | number>)[sortKey],
      sortDir,
      sortType
    );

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
    const prevBtn = document.getElementById("payrollPrev") as HTMLButtonElement | null;
    const nextBtn = document.getElementById("payrollNext") as HTMLButtonElement | null;
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= pages;
  };

  const applyRolePermissions = (): void => {
    const isHr = getActiveRole() === "HR";
    document
      .querySelectorAll<HTMLButtonElement>('[data-action="lock-save-run"]')
      .forEach((btn) => {
        btn.disabled = isHr;
      });
  };

  const renderAll = (): void => {
    updateToggleLabels();
    const displayRows = toDisplayRows(draft);
    populateKpis(displayRows);
    renderRegister(displayRows);
    applyRolePermissions();
  };

  const recomputeAndRender = (): void => {
    draft = computeDraft(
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
      cutoffStart,
      cutoffEnd
    );
    renderAll();
  };

  const syncCutoffPeriod = (explicitPeriod?: string, honorExplicit = false): void => {
    const periodSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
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
                .map((d) =>
                  Number(d.slice(8, 10)) <= 15 ? `${d.slice(0, 7)}-01` : `${d.slice(0, 7)}-16`
                )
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

  const setupTableSorting = (): void => {
    const table = document.getElementById("payrollRegisterTable") as HTMLTableElement | null;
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
    bindSortableHeaders(table, (key, dir) => {
      sortKey = key;
      sortDir = dir;
      currentPage = 1;
      renderRegister(toDisplayRows(draft));
    });
  };

  const reload = async (forceRefresh = false): Promise<void> => {
    setNotice("Loading payroll data from Google Sheets...");
    try {
      const settled = await Promise.allSettled([
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh,
          onRevalidated: (fresh) => {
            const overlay = readDemoOverlay();
            employees = overlay.employees ?? (fresh as EmployeeRow[]);
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<CompensationRow>("Compensation", {
          forceRefresh,
          onRevalidated: (fresh) => {
            const overlay = readDemoOverlay();
            compensation = overlay.compensation ?? (fresh as CompensationRow[]);
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<SettingRow>("Settings", {
          forceRefresh,
          onRevalidated: (fresh) => {
            settings = fresh as SettingRow[];
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<OvertimeRow>("Overtime", {
          forceRefresh,
          onRevalidated: (fresh) => {
            const overlay = readDemoOverlay();
            overtime = overlay.overtime ?? (fresh as OvertimeRow[]);
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<TimeEntryRow>("Time_Entries", {
          forceRefresh,
          onRevalidated: (fresh) => {
            const overlay = readDemoOverlay();
            timeEntries = overlay.timeEntries ?? (fresh as TimeEntryRow[]);
            syncCutoffPeriod();
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", {
          forceRefresh,
          onRevalidated: (fresh) => {
            const overlay = readDemoOverlay();
            disputes = overlay.disputes ?? (fresh as DisputeRow[]);
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<ScheduleTemplateRow>("Schedules", {
          forceRefresh,
          onRevalidated: (fresh) => {
            templates = fresh as ScheduleTemplateRow[];
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<ScheduleHistoryRow>("Schedule_History", {
          forceRefresh,
          onRevalidated: (fresh) => {
            history = fresh as ScheduleHistoryRow[];
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<CustomBreakRow>("Custom_Breaks", {
          forceRefresh,
          onRevalidated: (fresh) => {
            breaks = fresh as CustomBreakRow[];
            recomputeAndRender();
          },
        }),
        PayrollStore.getTable<HolidayRow>("Holidays", {
          forceRefresh,
          onRevalidated: (fresh) => {
            holidays = fresh as HolidayRow[];
            recomputeAndRender();
          },
        }),
      ]);

      const failedTables: string[] = [];
      const settledValue = <T,>(result: PromiseSettledResult<T[]>, table: string): T[] => {
        if (result.status === "fulfilled") return result.value;
        failedTables.push(table);
        return [];
      };
      const empData = settledValue<EmployeeRow>(settled[0] as PromiseSettledResult<EmployeeRow[]>, "Employees");
      const compData = settledValue<CompensationRow>(
        settled[1] as PromiseSettledResult<CompensationRow[]>,
        "Compensation"
      );
      const setData = settledValue<SettingRow>(settled[2] as PromiseSettledResult<SettingRow[]>, "Settings");
      const otData = settledValue<OvertimeRow>(settled[3] as PromiseSettledResult<OvertimeRow[]>, "Overtime");
      const teData = settledValue<TimeEntryRow>(settled[4] as PromiseSettledResult<TimeEntryRow[]>, "Time_Entries");
      const dispData = settledValue<DisputeRow>(
        settled[5] as PromiseSettledResult<DisputeRow[]>,
        "TimeEntry_Dispute"
      );
      const schedData = settledValue<ScheduleTemplateRow>(
        settled[6] as PromiseSettledResult<ScheduleTemplateRow[]>,
        "Schedules"
      );
      const histData = settledValue<ScheduleHistoryRow>(
        settled[7] as PromiseSettledResult<ScheduleHistoryRow[]>,
        "Schedule_History"
      );
      const breakData = settledValue<CustomBreakRow>(
        settled[8] as PromiseSettledResult<CustomBreakRow[]>,
        "Custom_Breaks"
      );
      const holData = settledValue<HolidayRow>(settled[9] as PromiseSettledResult<HolidayRow[]>, "Holidays");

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
        setNotice(
          `Computed draft payroll for ${draft.length} active employees (${getCutoffLabel(cutoffKey)}), but these tables failed to load: ${failedTables.join(", ")}.`
        );
      } else {
        setNotice(
          `Computed draft payroll for ${draft.length} active employees (${getCutoffLabel(cutoffKey)}).`
        );
      }
    } catch (err) {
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
    pageSize = Number((event.target as HTMLSelectElement).value) || 10;
    currentPage = 1;
    renderRegister(toDisplayRows(draft));
  });

  const handlePeriod = (period?: string, honorExplicit = false): void => {
    syncCutoffPeriod(period, honorExplicit);
    currentPage = 1;
    recomputeAndRender();
    setNotice(
      `Computed draft payroll for ${draft.length} active employees (${getCutoffLabel(cutoffKey)}).`
    );
  };

  document.addEventListener("periodchange", (event) => {
    handlePeriod((event as CustomEvent<{ period?: string }>).detail?.period, true);
  });

  document.addEventListener("headerready", () => {
    handlePeriod();
  });

  document.addEventListener("rolechange", () => {
    applyRolePermissions();
  });

  const recomputeBtn = document.querySelector<HTMLButtonElement>('[data-action="recompute-draft"]');
  recomputeBtn?.addEventListener("click", async () => {
    await reload(true);
  });

  const lockBtn = document.querySelector<HTMLButtonElement>('[data-action="lock-save-run"]');
  lockBtn?.addEventListener("click", async () => {
    if (getActiveRole() === "HR") {
      setNotice("HR preview mode is read-only. Switch to FINANCE to lock payroll runs.");
      return;
    }
    const label = getCutoffLabel(cutoffKey);
    if (!window.confirm(`Lock and save payroll run for ${label} to Generated_Payroll?`)) return;

    const displayRows = toDisplayRows(draft);
    const grossEarnings = round2(
      displayRows.reduce((s, r) => s + r.basic + r.holidayOt + r.allowances, 0)
    );
    const totalDeductions = round2(
      displayRows.reduce((s, r) => s + r.statutory + r.dtrDeduction, 0)
    );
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
    } catch (err) {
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
    } else {
      setNotice(`Payroll run locked and saved for ${label} (Net Pay: ${php(netPay)}).`);
    }
  });

  await reload();
}

void initPayrollGeneration();
initTheme();