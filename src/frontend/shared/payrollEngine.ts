import { normalizeDate, normalizeTime24, normalizeTimestamp, formatEmployeeName, normalizeComponentType } from "./dateUtils.js";

export { normalizeDate, normalizeTimestamp, normalizeTime24, formatEmployeeName, normalizeComponentType } from "./dateUtils.js";

export const ANTI_SPAM_MINUTES = 10;
export const SLOT_COUNT = 6;
export const DEFAULT_BREAK1_MINS = 60;
export const DEFAULT_BREAK2_MINS = 20;
export const STANDARD_WORK_DAYS_PER_MONTH = 22;

export const DEFAULT_SHIFT_WINDOW: ScheduleWindow = {
  startMinutes: 480,
  endMinutes: 1020,
  overnight: false,
  graceMinutes: 0,
};

export interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Base_Schedule?: string;
  Status: string;
}

export interface CompensationRow {
  "Employee ID": number;
  Type: string;
  Description: string;
  Amount: number;
  Frequency?: string;
  Effective_Date?: string;
}

export interface SettingRow {
  Parameter: string;
  Value: number;
}

export interface OvertimeRow {
  "Employee ID": number;
  Date: string;
  Hours: number;
  Remarks?: string;
}

export interface TimeEntryRow {
  "Employee ID": number;
  "Time Entry": string;
}

export interface DisputeRow {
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

export interface ScheduleTemplateRow {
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

export interface ScheduleHistoryRow {
  "Employee ID": number;
  "Schedule ID": string;
  Effective_From: string;
  Effective_To: string;
}

export interface CustomBreakRow {
  "Employee ID": number;
  "Break 1 Mins": number;
  "Break 2 Mins": number;
  Effective_From: string;
  Effective_To: string;
}

export interface HolidayRow {
  Date: string;
  "Holiday Name"?: string;
  Type: string;
  Rule?: string;
}

export interface ScheduleWindow {
  startMinutes: number;
  endMinutes: number;
  overnight: boolean;
  graceMinutes: number;
}

export interface ComputedPayrollRow {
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
  basicDaily?: number;
}

export function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function getSetting(settings: SettingRow[], key: string, fallback: number): number {
  const row = settings.find((s) => String(s.Parameter).trim() === key);
  const v = row ? Number(row.Value) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

export function getRateSetting(settings: SettingRow[], key: string, fallback: number): number {
  const raw = getSetting(settings, key, fallback);
  const value = Number.isFinite(raw) ? raw : fallback;
  return value > 1 ? value / 100 : value;
}

export function to24h(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?$/i.test(text)) return normalizeTime24(text);
  return normalizeTime24(normalizeTimestamp(text));
}

export function timeToMinutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

export function tokenToMinutes(hoursRaw: string, minutesRaw: string, periodRaw: string | undefined): number {
  let hours = Number(hoursRaw);
  const period = String(periodRaw ?? "").toUpperCase();
  if (period === "PM" && hours < 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours * 60 + Number(minutesRaw);
}

export function parseScheduleCell(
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

export function isWithinWindow(fromRaw: unknown, toRaw: unknown, dateStr: string): boolean {
  const from = normalizeDate(fromRaw ?? "");
  const to = normalizeDate(toRaw ?? "");
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}

export function weekdayName(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return names[new Date(y, m - 1, d).getDay()];
}

export function windowFromTemplate(template: ScheduleTemplateRow, dateStr: string): ScheduleWindow | null {
  const cell = (template as unknown as Record<string, unknown>)[weekdayName(dateStr)];
  const parsed = parseScheduleCell(cell);
  if (!parsed) return null;
  const grace = Number(template["Grace Period"] ?? 0);
  return { ...parsed, graceMinutes: Number.isFinite(grace) && grace > 0 ? grace : 0 };
}

export function resolveScheduleWindow(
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

export function resolveCustomBreak(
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

export function applyAntiSpamFilter(punches: string[]): string[] {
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

export function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + delta);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export interface CutoffConfig {
  c1Start: number;
  c1End: number;
  c2Start: number;
  c2End: number;
}

const CUTOFF_CONFIG_STORAGE_KEY = "ejdi_cutoff_config";
export const DEFAULT_CUTOFF_CONFIG: CutoffConfig = {
  c1Start: 11,
  c1End: 25,
  c2Start: 26,
  c2End: 10,
};

function clampDay(value: unknown, fallback: number): number {
  const num = Math.floor(Number(value));
  return Number.isFinite(num) && num >= 1 && num <= 31 ? num : fallback;
}

function readCachedCutoffConfig(): CutoffConfig {
  try {
    const raw = localStorage.getItem(CUTOFF_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CUTOFF_CONFIG };
    const parsed = JSON.parse(raw) as Partial<CutoffConfig>;
    return {
      c1Start: clampDay(parsed.c1Start, DEFAULT_CUTOFF_CONFIG.c1Start),
      c1End: clampDay(parsed.c1End, DEFAULT_CUTOFF_CONFIG.c1End),
      c2Start: clampDay(parsed.c2Start, DEFAULT_CUTOFF_CONFIG.c2Start),
      c2End: clampDay(parsed.c2End, DEFAULT_CUTOFF_CONFIG.c2End),
    };
  } catch {
    return { ...DEFAULT_CUTOFF_CONFIG };
  }
}

export function getCutoffConfig(settings?: SettingRow[]): CutoffConfig {
  if (!settings || settings.length === 0) {
    return readCachedCutoffConfig();
  }
  const map = new Map<string, number>();
  for (const s of settings) {
    map.set(String(s.Parameter ?? "").trim(), Number(s.Value));
  }
  const base = readCachedCutoffConfig();
  return {
    c1Start: map.has("Cutoff_1_Start") ? clampDay(map.get("Cutoff_1_Start"), base.c1Start) : base.c1Start,
    c1End: map.has("Cutoff_1_End") ? clampDay(map.get("Cutoff_1_End"), base.c1End) : base.c1End,
    c2Start: map.has("Cutoff_2_Start") ? clampDay(map.get("Cutoff_2_Start"), base.c2Start) : base.c2Start,
    c2End: map.has("Cutoff_2_End") ? clampDay(map.get("Cutoff_2_End"), base.c2End) : base.c2End,
  };
}

export function setCachedCutoffConfig(settings: SettingRow[]): CutoffConfig {
  const next = getCutoffConfig(settings);
  try {
    const prevRaw = localStorage.getItem(CUTOFF_CONFIG_STORAGE_KEY);
    const nextRaw = JSON.stringify(next);
    if (prevRaw !== nextRaw) {
      localStorage.setItem(CUTOFF_CONFIG_STORAGE_KEY, nextRaw);
      if (typeof document !== "undefined") {
        document.dispatchEvent(new CustomEvent("cutoffconfigchange", { detail: next }));
      }
    }
  } catch {
    /* Ignore storage errors */
  }
  return next;
}

function formatYmdClamped(year: number, month1Based: number, day: number): string {
  const d = new Date(year, month1Based - 1, 1);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const safeDay = Math.min(Math.max(1, day), lastDay);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
}

export function getCutoffRange(key: string, settings?: SettingRow[]): { start: string; end: string } {
  const [yStr, mStr, dStr] = key.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const cfg = getCutoffConfig(settings);
  const isFirst = dStr === "01";
  const startDay = isFirst ? cfg.c1Start : cfg.c2Start;
  const endDay = isFirst ? cfg.c1End : cfg.c2End;

  const start = formatYmdClamped(y, m, startDay);
  const crossesMonth = endDay < startDay;
  const end = formatYmdClamped(y, crossesMonth ? m + 1 : m, endDay);
  return { start, end };
}

export function previousCutoffKey(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (d === 16) return `${y}-${String(m).padStart(2, "0")}-01`;
  const prev = new Date(y, m - 2, 16);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-16`;
}

export function isFirstCutoffKey(key: string): boolean {
  return key.endsWith("-01");
}

export function getCurrentCutoffKey(settings?: SettingRow[]): string {
  return getCutoffKey(normalizeDate(new Date()), settings);
}

export function getCutoffLabel(key: string, settings?: SettingRow[]): string {
  const { start, end } = getCutoffRange(key, settings);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [sy, sm, sd] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  if (!sy || !ey) return key;
  if (sy === ey && sm === em) {
    return `${months[sm - 1]} ${sd} – ${ed}, ${sy}`;
  }
  if (sy === ey) {
    return `${months[sm - 1]} ${sd} – ${months[em - 1]} ${ed}, ${sy}`;
  }
  return `${months[sm - 1]} ${sd}, ${sy} – ${months[em - 1]} ${ed}, ${ey}`;
}

export function getCutoffKey(dateStr: string, settings?: SettingRow[]): string {
  const iso = normalizeDate(dateStr);
  if (!iso || iso.length < 10) return "";
  const [y, m, day] = iso.split("-").map(Number);
  const cfg = getCutoffConfig(settings);

  // Check Cutoff 1 in current month (and previous month if Cutoff 1 crosses month)
  if (cfg.c1End >= cfg.c1Start) {
    if (day >= cfg.c1Start && day <= cfg.c1End) {
      return `${y}-${String(m).padStart(2, "0")}-01`;
    }
  } else if (day >= cfg.c1Start) {
    return `${y}-${String(m).padStart(2, "0")}-01`;
  } else if (day <= cfg.c1End) {
    const prev = new Date(y, m - 2, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-01`;
  }

  // Check Cutoff 2 (may cross month boundary, e.g. 26 -> 10)
  if (cfg.c2End >= cfg.c2Start) {
    if (day >= cfg.c2Start && day <= cfg.c2End) {
      return `${y}-${String(m).padStart(2, "0")}-16`;
    }
  } else {
    if (day >= cfg.c2Start) {
      return `${y}-${String(m).padStart(2, "0")}-16`;
    }
    if (day <= cfg.c2End) {
      const prev = new Date(y, m - 2, 1);
      return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-16`;
    }
  }

  return day < cfg.c2Start
    ? `${y}-${String(m).padStart(2, "0")}-01`
    : `${y}-${String(m).padStart(2, "0")}-16`;
}

function buildPunchesByEmpDate(
  timeEntries: TimeEntryRow[],
  cutoffStart: string,
  cutoffEnd: string
): Map<number, Map<string, string[]>> {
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
  return punchesByEmpDate;
}

function buildDisputesByEmpDate(
  disputes: DisputeRow[],
  cutoffStart: string,
  cutoffEnd: string
): Map<number, Map<string, DisputeRow[]>> {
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
  return disputesByEmpDate;
}

function buildHolidayByDate(holidays: HolidayRow[]): Map<string, HolidayRow[]> {
  const holidayByDate = new Map<string, HolidayRow[]>();
  for (const hol of holidays) {
    const date = normalizeDate(hol.Date);
    if (!date) continue;
    const bucket = holidayByDate.get(date) ?? [];
    bucket.push(hol);
    holidayByDate.set(date, bucket);
  }
  return holidayByDate;
}

function buildTemplatesById(templates: ScheduleTemplateRow[]): Map<string, ScheduleTemplateRow> {
  const templatesById = new Map<string, ScheduleTemplateRow>();
  for (const t of templates) {
    templatesById.set(String(t["Schedule ID"] ?? "").trim(), t);
  }
  return templatesById;
}

function buildHistoryByEmp(history: ScheduleHistoryRow[]): Map<number, ScheduleHistoryRow[]> {
  const historyByEmp = new Map<number, ScheduleHistoryRow[]>();
  for (const h of history) {
    const id = Number(h["Employee ID"]);
    if (!Number.isFinite(id)) continue;
    const list = historyByEmp.get(id) ?? [];
    list.push(h);
    historyByEmp.set(id, list);
  }
  return historyByEmp;
}

function buildBreaksByEmp(breaks: CustomBreakRow[]): Map<number, CustomBreakRow[]> {
  const breaksByEmp = new Map<number, CustomBreakRow[]>();
  for (const b of breaks) {
    const id = Number(b["Employee ID"]);
    if (!Number.isFinite(id)) continue;
    const list = breaksByEmp.get(id) ?? [];
    list.push(b);
    breaksByEmp.set(id, list);
  }
  return breaksByEmp;
}

function buildCompByEmp(compensation: CompensationRow[]): Map<number, CompensationRow[]> {
  const compByEmp = new Map<number, CompensationRow[]>();
  for (const c of compensation) {
    const id = Number(c["Employee ID"]);
    if (!Number.isFinite(id)) continue;
    if (!compByEmp.has(id)) compByEmp.set(id, []);
    compByEmp.get(id)!.push(c);
  }
  return compByEmp;
}

/**
 * Enforces a 1.0-hour minimum threshold and rounds eligible overtime (>= 1.0 hr)
 * up to the nearest 0.5-hour increment (e.g., 0.8 -> 0, 1.0 -> 1.0, 1.2 -> 1.5, 1.6 -> 2.0).
 */
export function normalizePayableOtHours(rawHours: unknown): number {
  const hrs = Number(rawHours ?? 0);
  if (!Number.isFinite(hrs) || hrs < 1.0) return 0;
  return Math.ceil(hrs * 2) / 2;
}

function buildOtByEmp(overtime: OvertimeRow[], cutoffStart: string, cutoffEnd: string): Map<number, number> {
  const otByEmp = new Map<number, number>();
  for (const o of overtime) {
    const id = Number(o["Employee ID"]);
    const date = normalizeDate(o.Date);
    if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd) continue;
    const hrs = normalizePayableOtHours(o.Hours);
    if (hrs > 0) {
      otByEmp.set(id, (otByEmp.get(id) ?? 0) + hrs);
    }
  }
  return otByEmp;
}

export interface StatutoryFlags {
  includeSSS: boolean;
  includePhilHealth: boolean;
  includePagIBIG: boolean;
}

export interface EngineInput {
  employees: EmployeeRow[];
  compensation: CompensationRow[];
  settings: SettingRow[];
  overtime: OvertimeRow[];
  timeEntries: TimeEntryRow[];
  disputes: DisputeRow[];
  templates: ScheduleTemplateRow[];
  history: ScheduleHistoryRow[];
  breaks: CustomBreakRow[];
  holidays: HolidayRow[];
  cutoffKey: string;
  cutoffStart: string;
  cutoffEnd: string;
  statutoryFlags?: StatutoryFlags;
}

export function computePayrollEngine(input: EngineInput): ComputedPayrollRow[] {
  const {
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
  } = input;

  setCachedCutoffConfig(settings);

  const sssRate = getRateSetting(settings, "SSS_Rate", 0.12);
  const phRate = getRateSetting(settings, "PhilHealth_Rate", 0.05);
  const piRate = getRateSetting(settings, "PagIBIG_Rate", 0.02);
  const otMult = getSetting(settings, "OT_Multiplier", 1.25);
  const regHolidayPrem = getSetting(settings, "Regular_Holiday_Rate", 1.0);
  const specHolidayPrem = getSetting(settings, "Special_Holiday_Rate", 0.3);
  const isFirstCutoff = cutoffKey.endsWith("-01");

  const templatesById = buildTemplatesById(templates);
  const historyByEmp = buildHistoryByEmp(history);
  const breaksByEmp = buildBreaksByEmp(breaks);
  const holidayByDate = buildHolidayByDate(holidays);
  const punchesByEmpDate = buildPunchesByEmpDate(timeEntries, cutoffStart, cutoffEnd);
  const disputesByEmpDate = buildDisputesByEmpDate(disputes, cutoffStart, cutoffEnd);
  const compByEmp = buildCompByEmp(compensation);
  const otByEmp = buildOtByEmp(overtime, cutoffStart, cutoffEnd);

  const active = employees.filter((e) => String(e.Status ?? "").trim() === "Active");
  const rows: ComputedPayrollRow[] = [];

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
      const rawEff = String(c.Effective_Date ?? "").trim();
      if (rawEff) {
        const rangeParts = rawEff.split(/\s*[–—]\s*|\s+to\s+/i);
        if (rangeParts.length === 2) {
          const effFrom = normalizeDate(rangeParts[0]);
          const effTo = normalizeDate(rangeParts[1]);
          if (effFrom && effFrom > cutoffEnd) continue;
          if (effTo && effTo < cutoffStart) continue;
        } else {
          const effDate = normalizeDate(rawEff);
          if (effDate && effDate > cutoffEnd) continue;
        }
      }

      const amt = Number(c.Amount ?? 0);
      if (!Number.isFinite(amt) || amt === 0) continue;
      const desc = String(c.Description ?? "").toLowerCase();
      const freq = String(c.Frequency ?? "").trim().toLowerCase();
      const type = normalizeComponentType(c.Type);

      if (freq.includes("first") && !isFirstCutoff) continue;
      if (freq.includes("second") && isFirstCutoff) continue;

      const isPerCutoff =
        freq === "" ||
        freq.includes("semi") ||
        freq.includes("cutoff") ||
        freq.includes("per pay") ||
        freq.includes("first") ||
        freq.includes("second");
      const periodFactor = isPerCutoff ? 1 : freq.includes("daily") ? 0 : 0.5;

      if (type === "DEDUCT") {
        if (freq.includes("daily")) dailyDeductionRate += amt;
        else otherDeductions += amt * periodFactor;
        continue;
      }

      if (desc.includes("basic") || desc.includes("salary")) {
        const isDailyBasic =
          freq.includes("daily") || (!freq.includes("semi") && !freq.includes("month") && amt < 3000);
        if (isDailyBasic) dailyBasic += amt;
        else if (isPerCutoff) semiMonthlyBasic += amt;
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

      const holidayArr = holidayByDate.get(date);
      const holiday = holidayArr && holidayArr.length > 0 ? holidayArr[0] : null;
      const holRule = String(holiday?.Rule ?? "").trim().toLowerCase();
      const isEarlyDismissal =
        Boolean(holiday) && (holRule.includes("early dismissal") || holRule.includes("3:30"));

      if (schedule && !isLeave && punches.length > 0) {
        const lateMins = Math.max(
          0,
          timeToMinutes(punches[0]) - (schedule.startMinutes + schedule.graceMinutes)
        );
        let undertimeMins = 0;
        if (!schedule.overnight) {
          const effectiveEndMins = isEarlyDismissal
            ? Math.min(schedule.endMinutes, 15 * 60 + 30)
            : schedule.endMinutes;
          undertimeMins = Math.max(
            0,
            effectiveEndMins - timeToMinutes(punches[punches.length - 1])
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

        // Paid break: the scheduled break (break1Mins/break2Mins) counts toward
        // regular hours/pay and is never deducted. Excess overbreak minutes are
        // still tracked above for DTR_Audit audit-flag visibility but are NOT
        // deducted from pay here.
        totalPenaltyMins += lateMins + undertimeMins;
      }

      if (holiday && !isEarlyDismissal) {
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

    const basic = round2(
      dailyBasic > 0 ? dailyBasic * workedDays : fullCutoffBasic * attendanceRatio
    );

    const hourlyRate = effectiveDailyRate / 8;
    const otHours = otByEmp.get(id) ?? 0;
    const otPay = round2(otHours * hourlyRate * otMult);
    const holidayPay = round2(holidayFactorTotal * effectiveDailyRate);
    const holidayOt = round2(holidayPay + otPay);
    const allowances = round2(periodAllowances + dailyAllowanceRate * workedDays);
    const gross = round2(basic + holidayOt + allowances);

    const statutoryFlags = input.statutoryFlags;
    const includeSSS = statutoryFlags ? statutoryFlags.includeSSS : true;
    const includePhilHealth = statutoryFlags ? statutoryFlags.includePhilHealth : true;
    const includePagIBIG = statutoryFlags ? statutoryFlags.includePagIBIG : true;

    const sss = includeSSS ? round2(basic * sssRate) : 0;
    const philhealth = includePhilHealth ? round2(basic * phRate) : 0;
    const pagibig = includePagIBIG ? round2(basic * piRate) : 0;
    const statutory = round2(sss + philhealth + pagibig);

    const dtrMinuteDeduction = round2(totalPenaltyMins * (hourlyRate / 60));
    const roundedOtherDed = round2(otherDeductions + dailyDeductionRate * workedDays);
    const dtrDeduction = round2(dtrMinuteDeduction + roundedOtherDed);
    const totalDeductions = round2(statutory + dtrDeduction);
    const net = round2(gross - totalDeductions);

    rows.push({
      employeeId: id,
      name: formatEmployeeName(emp.Name) || String(id),
      days: workedDays,
      scheduledDays,
      basic,
      holidayPay,
      otPay,
      holidayOt,
      allowances,
      gross,
      sss,
      philhealth,
      pagibig,
      statutory,
      dtrMinuteDeduction,
      otherDeductions: roundedOtherDed,
      dtrDeduction,
      totalDeductions,
      net,
      basicDaily: dailyBasic > 0 ? dailyBasic : effectiveDailyRate,
    });
  }

  return rows;
}

export function computeCutoffTotals(rows: ComputedPayrollRow[]) {
  let gross = 0;
  let statTotal = 0;
  let dtrTotal = 0;
  let deductions = 0;
  let net = 0;
  let daysPresent = 0;
  let basic = 0;
  let holiday = 0;
  let ot = 0;
  let allowances = 0;
  let late = 0;
  let otherDeductions = 0;

  for (const r of rows) {
    gross += r.basic + r.holidayOt + r.allowances;
    statTotal += r.statutory;
    dtrTotal += r.dtrDeduction;
    deductions += r.statutory + r.dtrDeduction;
    net += r.net;
    daysPresent += r.days;
    basic += r.basic;
    holiday += r.holidayPay;
    ot += r.otPay;
    allowances += r.allowances;
    late += r.dtrMinuteDeduction;
    otherDeductions += r.otherDeductions;
  }

  return {
    gross: round2(gross),
    net: round2(net),
    basic: round2(basic),
    holiday: round2(holiday),
    ot: round2(ot),
    allowances: round2(allowances),
    late: round2(late),
    statutory: round2(statTotal),
    otherDeductions: round2(otherDeductions),
    daysPresent,
  };
}