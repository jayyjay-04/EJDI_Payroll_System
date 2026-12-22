import { PayrollStore } from "../../shared/store.js";
import { requireAuth } from "../../shared/auth.js";
import { sortRows, bindSortableHeaders, SortDirection, SortType } from "../../shared/tableSort.js";
import {
  formatEmployeeName,
  normalizeDate,
  normalizeTime24,
  normalizeTimestamp,
} from "../../shared/dateUtils.js";
import { normalizePayableOtHours } from "../../shared/payrollEngine.js";
import { initTheme } from "../../shared/theme.js";

/**
 * Shape of a row from the Employees sheet.
 */
interface EmployeeRow {
  "Employee ID": number;
  Name: string;
  Base_Schedule?: string;
  Status: string;
}

/**
 * Shape of a row from the Time_Entries sheet.
 */
interface TimeEntryRow {
  "Employee ID": number;
  "Time Entry": string;
}

/**
 * Shape of a row from the TimeEntry_Dispute sheet.
 */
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

/**
 * Shape of a row from the Overtime sheet.
 */
interface OvertimeRow {
  "Employee ID": number;
  Date: string;
  Hours: number;
  Remarks?: string;
  Reason?: string;
}

/**
 * Shape of a row from the Schedules sheet (shift templates).
 */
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

/**
 * Shape of a row from the Schedule_History sheet.
 */
interface ScheduleHistoryRow {
  "Employee ID": number;
  "Schedule ID": string;
  Effective_From: string;
  Effective_To: string;
}

/**
 * Shape of a row from the Custom_Breaks sheet.
 */
interface CustomBreakRow {
  "Employee ID": number;
  "Break 1 Mins": number;
  "Break 2 Mins": number;
  Effective_From: string;
  Effective_To: string;
}

/**
 * Shape of a row from the Holidays sheet.
 */
interface HolidayRow {
  Date: string;
  "Holiday Name"?: string;
  Type: string;
}

/**
 * Shape of a row from the Settings sheet.
 */
interface SettingRow {
  Parameter: string;
  Value: number;
}

/**
 * Resolved shift window for one employee-day, in minutes since midnight.
 */
interface ScheduleWindow {
  startMinutes: number;
  endMinutes: number;
  overnight: boolean;
  graceMinutes: number;
}

/**
 * One evaluated employee-day in the audit queue.
 */
interface AuditRow {
  employeeId: number;
  name: string;
  date: string;
  scheduleLabel: string;
  slots: (string | null)[];
  lateMins: number;
  undertimeMins: number;
  overbreakMins: number;
  status: "Clean" | "Late / UT" | "Overbreak" | "Incomplete" | "Corrected" | "On Leave";
  hasCorrection: boolean;
  hasLeave: boolean;
}

/**
 * Display-ready dispute row with resolved employee name and slot values.
 */
interface DisputeDisplayRow {
  index: number;
  date: string;
  employeeId: number;
  name: string;
  slots: (string | null)[];
  remarks: string;
}

/**
 * Display-ready overtime row with resolved employee name and reason text.
 */
interface OvertimeDisplayRow {
  index: number;
  date: string;
  employeeId: number;
  name: string;
  hours: number;
  reason: string;
}

const ANTI_SPAM_MINUTES = 10;
const SLOT_COUNT = 6;
const SLOT_LABELS = ["Time In", "Lunch Out", "Lunch In", "Break Out", "Break In", "Time Out"];

/**
 * Standard shift used when no schedule template resolves: 08:00-17:00, no grace.
 */
const DEFAULT_SHIFT_WINDOW: ScheduleWindow = {
  startMinutes: 480,
  endMinutes: 1020,
  overnight: false,
  graceMinutes: 0,
};
const DEFAULT_BREAK1_MINS = 60;
const DEFAULT_BREAK2_MINS = 20;
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
const LEGACY_ROLE_STORAGE_KEY = "ejdi_role";

/**
 * Escapes HTML special characters before rendering values into table markup.
 */
function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Converts a 24-hour or 12-hour time string into civilian 12-hour clock format (h:mm AM/PM).
 */
function formatTime12h(value: string): string {
  const text = String(value ?? "");
  const periodMatch = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)/i);
  if (periodMatch) {
    return `${Number(periodMatch[1])}:${periodMatch[2]} ${periodMatch[4].toUpperCase()}`;
  }
  const match = text.match(/(\d{1,2}):(\d{2})/);
  if (!match) return text;
  let hours = Number(match[1]);
  const suffix = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${match[2]} ${suffix}`;
}

/**
 * Converts a spreadsheet time value into 24-hour HH:mm:ss Asia/Manila wall time.
 */
function to24h(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?$/i.test(text)) return normalizeTime24(text);
  return normalizeTime24(normalizeTimestamp(text));
}

/**
 * Converts an HH:mm:ss time string into total minutes since midnight.
 */
function timeToMinutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

/**
 * Converts minutes since midnight into civilian 12-hour clock format.
 */
function minutesTo12h(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hours = hours24 % 12 || 12;
  return `${hours}:${String(mins).padStart(2, "0")} ${suffix}`;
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
 * Returns the weekday column name of the Schedules sheet for a date.
 */
function weekdayName(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return names[new Date(y, m - 1, d).getDay()];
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
 * Removes consecutive punches that occur within the anti-spam window of the
 * previously kept punch, returning chronologically ordered valid punches.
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
 * Resolves the [start, end] date range of a semi-monthly cutoff key.
 */
function getCutoffRange(key: string): { start: string; end: string } {
  const [y, m, d] = key.split("-");
  const startDay = d === "01" ? 1 : 16;
  const endDay = d === "01" ? 15 : new Date(Number(y), Number(m), 0).getDate();
  return {
    start: `${y}-${m}-${String(startDay).padStart(2, "0")}`,
    end: `${y}-${m}-${String(endDay).padStart(2, "0")}`,
  };
}

/**
 * Computes the semi-monthly cutoff key containing today (Asia/Manila date).
 */
function getCurrentCutoffKey(): string {
  const today = normalizeDate(new Date());
  const day = Number(today.slice(8, 10));
  return day <= 15 ? `${today.slice(0, 7)}-01` : `${today.slice(0, 7)}-16`;
}

/**
 * Reads the saved cutoff key from sessionStorage, defaulting to today's cutoff.
 */
function resolveSavedCutoffKey(): string {
  try {
    const saved = sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
    if (/^\d{4}-\d{2}-(01|16)$/.test(saved)) return saved;
  } catch {
    return getCurrentCutoffKey();
  }
  return getCurrentCutoffKey();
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
 * Reads the active preview role from sessionStorage, defaulting to FINANCE.
 */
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

/**
 * Returns the active user identifier for Updates sheet audit stamps.
 */
function getUpdatedBy(): string {
  try {
    return sessionStorage.getItem("ejdi_user") || getActiveRole();
  } catch {
    return "System";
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
 * Formats an overtime hour value for display.
 */
function formatOvertimeHours(hours: unknown): string {
  const num = Number(hours ?? 0);
  return Number.isFinite(num) ? num.toFixed(2) : "0.00";
}

/**
 * Initializes the Stage 3 DTR Audit module and binds live Google Sheets tables.
 */
async function initDtrAudit(): Promise<void> {
  const notice = document.getElementById("auditNotice");
  const setNotice = (message: string): void => {
    if (notice) notice.textContent = message;
  };

  let employees: EmployeeRow[] = [];
  let timeEntries: TimeEntryRow[] = [];
  let disputes: DisputeRow[] = [];
  let overtime: OvertimeRow[] = [];
  let templates: ScheduleTemplateRow[] = [];
  let history: ScheduleHistoryRow[] = [];
  let breaks: CustomBreakRow[] = [];
  let holidays: HolidayRow[] = [];
  let settings: SettingRow[] = [];

  let templatesById = new Map<string, ScheduleTemplateRow>();
  let historyByEmp = new Map<number, ScheduleHistoryRow[]>();
  let breaksByEmp = new Map<number, CustomBreakRow[]>();
  let holidaysByDate = new Map<string, HolidayRow[]>();
  let punchesByEmpDate = new Map<number, Map<string, string[]>>();
  let disputesByEmpDate = new Map<number, Map<string, DisputeRow[]>>();
  let employeeNameById = new Map<number, string>();

  let auditRows: AuditRow[] = [];

  let cutoffKey = resolveSavedCutoffKey();
  let range = getCutoffRange(cutoffKey);
  let cutoffStart = range.start;
  let cutoffEnd = range.end;

  let flagSortKey = "date";
  let flagSortDir: SortDirection = "asc";
  let disputeSortKey = "date";
  let disputeSortDir: SortDirection = "desc";
  let otSortKey = "date";
  let otSortDir: SortDirection = "desc";

  let flagPage = 1;
  let disputePage = 1;
  let otPage = 1;
  let flagPageSize = 10;
  let disputePageSize = 10;
  let otPageSize = 10;

  let modalKind: "dispute" | "overtime" | null = null;
  let editingDisputeIndex: number | null = null;

  const modalBackdrop = document.getElementById("auditModalBackdrop");
  const modalForm = document.getElementById("auditModalForm") as HTMLFormElement | null;
  const modalTitle = document.getElementById("auditModalTitle");

  /**
   * Resolves the display name for an employee ID.
   */
  const employeeName = (employeeId: number): string =>
    employeeNameById.get(employeeId) ?? String(employeeId);

  /**
   * Maps a sort key to its comparison type.
   */
  const sortTypeFor = (key: string): SortType => {
    if (["employeeId", "lateMins", "undertimeMins", "overbreakMins", "hours"].includes(key)) {
      return "number";
    }
    if (key === "date") return "date";
    return "string";
  };

  /**
   * Builds a row accessor for sortRows from a dynamic sort key.
   */
  const keyAccessor =
    <T,>(key: string) =>
    (row: T): string | number | null | undefined => {
      const value = (row as unknown as Record<string, unknown>)[key];
      if (typeof value === "number" || typeof value === "string") return value;
      return value == null ? null : String(value);
    };

  /**
   * Slices one page out of a sorted row list, clamping the page number.
   */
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

  /**
   * Updates a pagination bar's info label and Prev/Next disabled states.
   */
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

  /**
   * Binds sortable headers on a table exactly once, adding sort indicators.
   */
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

  /**
   * Rebuilds the per-employee lookup indexes from the current table state.
   */
  const buildIndexes = (): void => {
    templatesById = new Map<string, ScheduleTemplateRow>();
    for (const template of templates) {
      templatesById.set(String(template["Schedule ID"] ?? "").trim(), template);
    }

    historyByEmp = new Map<number, ScheduleHistoryRow[]>();
    for (const row of history) {
      const employeeId = Number(row["Employee ID"]);
      if (!Number.isFinite(employeeId)) continue;
      const bucket = historyByEmp.get(employeeId) ?? [];
      bucket.push(row);
      historyByEmp.set(employeeId, bucket);
    }

    breaksByEmp = new Map<number, CustomBreakRow[]>();
    for (const row of breaks) {
      const employeeId = Number(row["Employee ID"]);
      if (!Number.isFinite(employeeId)) continue;
      const bucket = breaksByEmp.get(employeeId) ?? [];
      bucket.push(row);
      breaksByEmp.set(employeeId, bucket);
    }

    holidaysByDate = new Map<string, HolidayRow[]>();
    for (const holiday of holidays) {
      const date = normalizeDate(holiday.Date);
      if (!date) continue;
      const bucket = holidaysByDate.get(date) ?? [];
      bucket.push(holiday);
      holidaysByDate.set(date, bucket);
    }

    punchesByEmpDate = new Map<number, Map<string, string[]>>();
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

    disputesByEmpDate = new Map<number, Map<string, DisputeRow[]>>();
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

    employeeNameById = new Map<number, string>();
    for (const emp of employees) {
      employeeNameById.set(Number(emp["Employee ID"]), formatEmployeeName(emp.Name));
    }
  };

  /**
   * Evaluates one employee-day into an audit row, preferring Correction dispute
   * punches over raw biometric punches and exempting approved LEAVE days.
   * Only days with an odd punch count (> 0) are flagged as Incomplete.
   */
  const evaluateDay = (emp: EmployeeRow, dateStr: string): AuditRow | null => {
    const employeeId = Number(emp["Employee ID"]);
    const schedule = resolveScheduleWindow(emp, dateStr, templatesById, historyByEmp);
    const disputeRows = disputesByEmpDate.get(employeeId)?.get(dateStr) ?? [];
    const isLeave = disputeRows.some((r) => String(r.Remarks ?? "").trim().toUpperCase() === "LEAVE");
    const correctionRows = disputeRows.filter(
      (r) => String(r.Remarks ?? "").trim().toUpperCase() === "CORRECTION"
    );
    const hasCorrection = correctionRows.length > 0;

    const correctionTimes: string[] = [];
    for (const row of correctionRows) {
      for (let i = 1; i <= SLOT_COUNT; i++) {
        const value = (row as unknown as Record<string, unknown>)[`Time Entry ${i}`];
        if (value !== null && value !== undefined && String(value).trim() !== "") {
          correctionTimes.push(String(value));
        }
      }
    }

    const rawTimes = punchesByEmpDate.get(employeeId)?.get(dateStr) ?? [];
    const sourceTimes = correctionTimes.length > 0 ? correctionTimes : rawTimes;
    const punches = applyAntiSpamFilter(
      sourceTimes.map(to24h).filter((t) => t.includes(":")).sort()
    ).slice(0, SLOT_COUNT);

    if (!schedule && punches.length === 0 && !isLeave && !hasCorrection) return null;

    let lateMins = 0;
    let undertimeMins = 0;
    let overbreakMins = 0;

    if (schedule && !isLeave && punches.length > 0) {
      lateMins = Math.max(
        0,
        timeToMinutes(punches[0]) - (schedule.startMinutes + schedule.graceMinutes)
      );
      if (!schedule.overnight) {
        undertimeMins = Math.max(
          0,
          schedule.endMinutes - timeToMinutes(punches[punches.length - 1])
        );
      }

      const customBreak = resolveCustomBreak(employeeId, dateStr, breaksByEmp) ?? {
        break1Mins: DEFAULT_BREAK1_MINS,
        break2Mins: DEFAULT_BREAK2_MINS,
      };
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
    }

    const isIncomplete = !isLeave && punches.length > 0 && punches.length % 2 === 1;

    let status: AuditRow["status"];
    if (isLeave) status = "On Leave";
    else if (isIncomplete) status = "Incomplete";
    else if (overbreakMins > 0) status = "Overbreak";
    else if (lateMins > 0 || undertimeMins > 0) status = "Late / UT";
    else if (hasCorrection) status = "Corrected";
    else status = "Clean";

    const isHoliday = (holidaysByDate.get(dateStr) ?? []).length > 0;
    const scheduleLabel = schedule
      ? `${minutesTo12h(schedule.startMinutes)} – ${minutesTo12h(schedule.endMinutes)}${isHoliday ? " · Holiday" : ""}`
      : "Rest Day";

    const slots: (string | null)[] = SLOT_LABELS.map((_, i) => punches[i] ?? null);

    return {
      employeeId,
      name: formatEmployeeName(emp.Name) || String(employeeId),
      date: dateStr,
      scheduleLabel,
      slots,
      lateMins,
      undertimeMins,
      overbreakMins,
      status,
      hasCorrection,
      hasLeave: isLeave,
    };
  };

  /**
   * Recomputes audit rows for every active employee across the active cutoff.
   */
  const evaluateAuditRows = (): void => {
    buildIndexes();
    const activeEmployees = employees.filter((e) => String(e.Status ?? "").trim() === "Active");
    const rows: AuditRow[] = [];
    for (const emp of activeEmployees) {
      for (let date = cutoffStart; date <= cutoffEnd; date = addDays(date, 1)) {
        const row = evaluateDay(emp, date);
        if (row) rows.push(row);
      }
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId);
    auditRows = rows;
  };

  /**
   * Checks whether an audit row is an exception for KPI and default filtering.
   */
  const isExceptionRow = (row: AuditRow): boolean =>
    row.status === "Incomplete" || row.status === "Overbreak" || row.status === "Late / UT";

  /**
   * Populates the KPI strip with cutoff-scoped live totals.
   */
  const renderKpis = (): void => {
    const exceptionEl = document.getElementById("exceptionCountValue");
    const flagMinsEl = document.getElementById("flagMinsValue");
    const flagMinsSub = document.getElementById("flagMinsSub");
    const disputeEl = document.getElementById("disputeCountValue");
    const otHoursEl = document.getElementById("overtimeHoursValue");
    const otSubEl = document.getElementById("overtimeCountSub");
    const cutoffLabelEl = document.getElementById("auditCutoffLabel");
    const otTagEl = document.getElementById("otMultiplierTag");

    const lateTotal = auditRows.reduce((sum, r) => sum + r.lateMins, 0);
    const utTotal = auditRows.reduce((sum, r) => sum + r.undertimeMins, 0);
    const overTotal = auditRows.reduce((sum, r) => sum + r.overbreakMins, 0);

    const disputesInCutoff = disputes.filter((d) => {
      const date = normalizeDate(d.Date);
      return date >= cutoffStart && date <= cutoffEnd;
    }).length;

    const otInCutoff = overtime.filter((o) => {
      const date = normalizeDate(o.Date);
      return date >= cutoffStart && date <= cutoffEnd;
    });
    const otHours = otInCutoff.reduce((sum, o) => {
      return sum + normalizePayableOtHours(o.Hours);
    }, 0);

    if (exceptionEl) exceptionEl.textContent = String(auditRows.filter(isExceptionRow).length);
    if (flagMinsEl) flagMinsEl.textContent = String(lateTotal + utTotal + overTotal);
    if (flagMinsSub) {
      flagMinsSub.textContent = `Late ${lateTotal} · UT ${utTotal} · Overbreak ${overTotal}`;
    }
    if (disputeEl) disputeEl.textContent = String(disputesInCutoff);
    if (otHoursEl) otHoursEl.textContent = formatOvertimeHours(otHours);
    if (otSubEl) {
      otSubEl.textContent = `${otInCutoff.length} row${otInCutoff.length === 1 ? "" : "s"} in active cutoff`;
    }
    if (cutoffLabelEl) cutoffLabelEl.textContent = getCutoffLabel(cutoffKey);
    if (otTagEl) {
      otTagEl.textContent = `OT Multiplier: ${getSettingNumber(settings, "OT_Multiplier", 1.25)}×`;
    }
  };

  /**
   * Checks whether an audit row matches the active flag-type filter.
   */
  const matchesFlagType = (row: AuditRow, filter: string): boolean => {
    if (filter === "INCOMPLETE") return row.status === "Incomplete";
    if (filter === "LATE_UT") return row.lateMins > 0 || row.undertimeMins > 0;
    if (filter === "OVERBREAK") return row.overbreakMins > 0;
    if (filter === "CORRECTED_LEAVE") return row.hasCorrection || row.hasLeave;
    return true;
  };

  /**
   * Maps an audit status to its pill modifier class.
   */
  const statusPillClass = (status: AuditRow["status"]): string => {
    if (status === "Incomplete" || status === "Overbreak") return "pill-dark";
    if (status === "Late / UT" || status === "Corrected") return "pill-outline";
    return "pill-muted";
  };

  /**
   * Renders the audit exceptions queue with filtering, sorting, and pagination.
   */
  const renderFlags = (): void => {
    const tbody = document.getElementById("auditFlagsBody");
    if (!tbody) return;

    const exceptionsOnly =
      (document.getElementById("exceptionsOnlyToggle") as HTMLInputElement | null)?.checked ?? true;
    const filter =
      (document.getElementById("flagTypeFilter") as HTMLSelectElement | null)?.value || "ALL";
    const search = ((document.getElementById("flagSearch") as HTMLInputElement | null)?.value || "")
      .trim()
      .toLowerCase();

    const visible = auditRows.filter((row) => {
      if (exceptionsOnly && !isExceptionRow(row)) return false;
      if (!matchesFlagType(row, filter)) return false;
      if (
        search &&
        !String(row.employeeId).includes(search) &&
        !row.name.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });

    const sorted = sortRows(
      visible,
      keyAccessor<AuditRow>(flagSortKey),
      flagSortDir,
      sortTypeFor(flagSortKey)
    );
    const { pageRows, page, pages, total } = paginate(sorted, flagPage, flagPageSize);
    flagPage = page;

    const emptyMessage =
      auditRows.length === 0
        ? `No employee-days evaluated for the ${getCutoffLabel(cutoffKey)} cutoff. Try another cutoff in the header selector.`
        : exceptionsOnly
          ? `No exceptions in the ${getCutoffLabel(cutoffKey)} cutoff — ${auditRows.length} audited days are Clean, Corrected, or On Leave. Uncheck Exceptions Only to view all days.`
          : "No audit rows match the current filters.";

    const isHr = getActiveRole() === "HR";
    tbody.innerHTML =
      pageRows
        .map((row) => {
          const punchesHtml = SLOT_LABELS.map((label, i) => {
            const value = row.slots[i];
            return value
              ? `<span title="${escapeHtml(label)}: ${escapeHtml(formatTime12h(value))}">${escapeHtml(formatTime12h(value))}</span>`
              : `<span class="slot-missing" title="${escapeHtml(label)}">—</span>`;
          }).join(" · ");

          return `
            <tr>
              <td class="mono">${row.employeeId}</td>
              <td><strong>${escapeHtml(row.name)}</strong></td>
              <td class="mono">${row.date}</td>
              <td class="mono">${escapeHtml(row.scheduleLabel)}</td>
              <td class="punches-cell mono">${punchesHtml}</td>
              <td class="num">${row.lateMins > 0 ? row.lateMins : "—"}</td>
              <td class="num">${row.undertimeMins > 0 ? row.undertimeMins : "—"}</td>
              <td class="num">${row.overbreakMins > 0 ? row.overbreakMins : "—"}</td>
              <td><span class="pill ${statusPillClass(row.status)}">${row.status}</span></td>
              <td>
                <button
                  type="button"
                  class="btn-outline btn-xs"
                  data-fix-dispute
                  data-emp="${row.employeeId}"
                  data-date="${row.date}"
                  ${isHr ? "disabled" : ""}
                >
                  Fix / Dispute
                </button>
              </td>
            </tr>`;
        })
        .join("") ||
      `<tr><td colspan="10" class="empty-cell">${emptyMessage}</td></tr>`;

    setPager("flagsPageInfo", "flagsPrev", "flagsNext", page, pages, total);
    bindSortOnce(document.getElementById("flagsTable") as HTMLTableElement | null, (key, dir) => {
      flagSortKey = key;
      flagSortDir = dir;
      flagPage = 1;
      renderFlags();
    });
  };

  /**
   * Extracts the six slot values from a dispute row.
   */
  const slotsFromDispute = (row: DisputeRow): (string | null)[] =>
    SLOT_LABELS.map((_, i) => {
      const value = (row as unknown as Record<string, unknown>)[`Time Entry ${i + 1}`];
      return value !== null && value !== undefined && String(value).trim() !== ""
        ? String(value)
        : null;
    });

  /**
   * Renders the TimeEntry_Dispute table body with remarks filtering and pagination.
   */
  const renderDisputes = (): void => {
    const tbody = document.getElementById("disputesBody");
    if (!tbody) return;

    const filter = (
      (document.getElementById("disputeFilter") as HTMLSelectElement | null)?.value || "ALL"
    ).trim();

    const displayRows: DisputeDisplayRow[] = disputes.map((d, index) => {
      const employeeId = Number(d["Employee ID"]);
      return {
        index,
        date: normalizeDate(d.Date),
        employeeId,
        name: employeeName(employeeId),
        slots: slotsFromDispute(d),
        remarks: String(d.Remarks ?? "").trim(),
      };
    });

    const filtered = displayRows.filter(
      (d) => filter === "ALL" || d.remarks.toUpperCase() === filter.toUpperCase()
    );

    const sorted = sortRows(
      filtered,
      keyAccessor<DisputeDisplayRow>(disputeSortKey),
      disputeSortDir,
      sortTypeFor(disputeSortKey)
    );
    const { pageRows, page, pages, total } = paginate(sorted, disputePage, disputePageSize);
    disputePage = page;

    const isHr = getActiveRole() === "HR";
    tbody.innerHTML =
      pageRows
        .map(
          (d) => `
            <tr>
              <td class="mono">${d.date}</td>
              <td class="mono">${d.employeeId}</td>
              <td><strong>${escapeHtml(d.name)}</strong></td>
              ${d.slots
                .map(
                  (slot) =>
                    `<td class="mono">${slot ? escapeHtml(formatTime12h(to24h(slot))) : "—"}</td>`
                )
                .join("")}
              <td><span class="pill ${d.remarks.toUpperCase() === "LEAVE" ? "pill-dark" : "pill-outline"}">${escapeHtml(d.remarks || "—")}</span></td>
              <td class="row-actions">
                <button type="button" class="btn-outline btn-xs" data-dispute-edit="${d.index}" ${isHr ? "disabled" : ""}>Edit</button>
                <button type="button" class="btn-outline btn-xs" data-dispute-remove="${d.index}" ${isHr ? "disabled" : ""}>Remove</button>
              </td>
            </tr>`
        )
        .join("") ||
      `<tr><td colspan="11" class="empty-cell">No dispute entries match the current filter.</td></tr>`;

    setPager("disputesPageInfo", "disputesPrev", "disputesNext", page, pages, total);
    bindSortOnce(
      document.getElementById("disputesTable") as HTMLTableElement | null,
      (key, dir) => {
        disputeSortKey = key;
        disputeSortDir = dir;
        disputePage = 1;
        renderDisputes();
      }
    );
  };

  /**
   * Renders the Overtime table body with sorting and pagination.
   */
  const renderOvertime = (): void => {
    const tbody = document.getElementById("overtimeBody");
    if (!tbody) return;

    const displayRows: OvertimeDisplayRow[] = overtime.map((o, index) => {
      const employeeId = Number(o["Employee ID"]);
      return {
        index,
        date: normalizeDate(o.Date),
        employeeId,
        name: employeeName(employeeId),
        hours: Number(o.Hours ?? 0),
        reason: String(o.Remarks ?? o.Reason ?? "").trim(),
      };
    });

    const sorted = sortRows(
      displayRows,
      keyAccessor<OvertimeDisplayRow>(otSortKey),
      otSortDir,
      sortTypeFor(otSortKey)
    );
    const { pageRows, page, pages, total } = paginate(sorted, otPage, otPageSize);
    otPage = page;

    const isHr = getActiveRole() === "HR";
    tbody.innerHTML =
      pageRows
        .map(
          (o) => `
            <tr>
              <td class="mono">${o.date}</td>
              <td class="mono">${o.employeeId}</td>
              <td><strong>${escapeHtml(o.name)}</strong></td>
              <td class="num"><strong>${formatOvertimeHours(o.hours)}</strong></td>
              <td title="${escapeHtml(o.reason)}">${escapeHtml(o.reason || "—")}</td>
              <td class="row-actions">
                <button type="button" class="btn-outline btn-xs" data-ot-remove="${o.index}" ${isHr ? "disabled" : ""}>Remove</button>
              </td>
            </tr>`
        )
        .join("") ||
      `<tr><td colspan="6" class="empty-cell">No approved overtime entries yet.</td></tr>`;

    setPager("overtimePageInfo", "overtimePrev", "overtimeNext", page, pages, total);
    bindSortOnce(
      document.getElementById("overtimeTable") as HTMLTableElement | null,
      (key, dir) => {
        otSortKey = key;
        otSortDir = dir;
        otPage = 1;
        renderOvertime();
      }
    );
  };

  /**
   * Disables write actions while HR preview mode is active.
   */
  const applyRolePermissions = (): void => {
    const isHr = getActiveRole() === "HR";
    document
      .querySelectorAll<HTMLButtonElement>(
        '[data-action="file-dispute"], [data-action="add-ot-record"], [data-action="finalize-dtr"]'
      )
      .forEach((btn) => {
        btn.disabled = isHr;
      });
  };

  /**
   * Recomputes the audit engine and re-renders every tab and the KPI strip.
   */
  const renderAll = (): void => {
    evaluateAuditRows();
    renderKpis();
    renderFlags();
    renderDisputes();
    renderOvertime();
    applyRolePermissions();
  };

  /**
   * Sets up tab switching between Flags, Disputes, and Overtime views.
   */
  const setupTabs = (): void => {
    const tabButtons = document.querySelectorAll<HTMLButtonElement>(".tab-btn[data-tab]");
    const panels = document.querySelectorAll<HTMLElement>("[data-tab-panel]");
    tabButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        tabButtons.forEach((b) => {
          const isMatch = b.dataset.tab === target;
          b.classList.toggle("active", isMatch);
          b.setAttribute("aria-selected", String(isMatch));
        });
        panels.forEach((p) => {
          p.hidden = p.dataset.tabPanel !== target;
        });
      });
    });
  };

  /**
   * Opens the shared audit modal with the given title and form fields.
   */
  const openModal = (title: string, fieldsHtml: string): void => {
    if (modalTitle) modalTitle.textContent = title;
    if (modalForm) modalForm.innerHTML = fieldsHtml;
    if (modalBackdrop) modalBackdrop.hidden = false;
    const cancelBtn = modalForm?.querySelector<HTMLButtonElement>("[data-modal-cancel]");
    cancelBtn?.addEventListener("click", () => closeModal());
  };

  /**
   * Closes the shared audit modal and clears its transient state.
   */
  const closeModal = (): void => {
    if (modalBackdrop) modalBackdrop.hidden = true;
    if (modalForm) modalForm.innerHTML = "";
    modalKind = null;
    editingDisputeIndex = null;
  };

  /**
   * Builds employee dropdown options for the dispute and overtime modals.
   */
  const employeeOptions = (selectedId?: number): string =>
    employees
      .map((emp) => {
        const id = Number(emp["Employee ID"]);
        const selected = selectedId !== undefined && id === selectedId ? " selected" : "";
        return `<option value="${id}"${selected}>${id} · ${escapeHtml(formatEmployeeName(emp.Name))}</option>`;
      })
      .join("");

  /**
   * Returns today's date when inside the active cutoff, otherwise the cutoff start.
   */
  const defaultDateInCutoff = (): string => {
    const today = normalizeDate(new Date());
    return today >= cutoffStart && today <= cutoffEnd ? today : cutoffStart;
  };

  /**
   * Opens the dispute / leave modal, optionally pre-filled for Fix or Edit flows.
   */
  const openDisputeModal = (prefill?: {
    empId?: number;
    date?: string;
    disputeIndex?: number;
  }): void => {
    if (getActiveRole() === "HR") {
      setNotice("HR preview mode is read-only. Switch to FINANCE to log disputes.");
      return;
    }

    editingDisputeIndex = prefill?.disputeIndex ?? null;
    const existing = editingDisputeIndex !== null ? disputes[editingDisputeIndex] : undefined;
    const empId = prefill?.empId ?? (existing ? Number(existing["Employee ID"]) : undefined);
    const dateVal =
      prefill?.date ?? (existing ? normalizeDate(existing.Date) : defaultDateInCutoff());
    const typeVal =
      existing && String(existing.Remarks ?? "").trim().toUpperCase() === "LEAVE"
        ? "LEAVE"
        : "Correction";

    const slotFields = SLOT_LABELS.map((label, i) => {
      const raw = existing ? slotsFromDispute(existing)[i] : null;
      const value = raw ? to24h(raw).slice(0, 5) : "";
      return `
        <label class="modal-field">
          <span>${label} (Time Entry ${i + 1})</span>
          <input type="time" name="slot${i + 1}" step="60" value="${value}" />
        </label>`;
    }).join("");

    modalKind = "dispute";
    openModal(
      existing ? "Edit Dispute / Leave" : "Log Dispute / Leave",
      `
        <label class="modal-field">
          <span>Employee</span>
          <select name="employeeId" required>${employeeOptions(empId)}</select>
        </label>
        <label class="modal-field">
          <span>Date</span>
          <input type="date" name="date" value="${dateVal}" required />
        </label>
        <label class="modal-field">
          <span>Entry Type</span>
          <select name="disputeType" id="disputeTypeSelect">
            <option value="Correction"${typeVal === "Correction" ? " selected" : ""}>Time Correction</option>
            <option value="LEAVE"${typeVal === "LEAVE" ? " selected" : ""}>Approved Leave</option>
          </select>
        </label>
        <div class="slot-grid" id="disputeSlotFields" ${typeVal === "LEAVE" ? "hidden" : ""}>
          ${slotFields}
        </div>
        <div class="modal-actions">
          <button type="button" class="btn-outline" data-modal-cancel>Cancel</button>
          <button type="submit" class="btn-primary">${existing ? "Save Dispute" : "Log Dispute"}</button>
        </div>`
    );
  };

  /**
   * Opens the overtime modal for logging approved OT hours.
   */
  const openOtModal = (): void => {
    if (getActiveRole() === "HR") {
      setNotice("HR preview mode is read-only. Switch to FINANCE to log overtime.");
      return;
    }

    modalKind = "overtime";
    openModal(
      "Log Overtime",
      `
        <label class="modal-field">
          <span>Employee</span>
          <select name="employeeId" required>${employeeOptions()}</select>
        </label>
        <label class="modal-field">
          <span>Date</span>
          <input type="date" name="date" value="${defaultDateInCutoff()}" required />
        </label>
        <label class="modal-field">
          <span>Approved OT Hours (min 1.0, 0.5-hr increments)</span>
          <input type="number" name="hours" step="0.5" min="1" value="1" required />
        </label>
        <label class="modal-field">
          <span>Reason / Remarks</span>
          <input type="text" name="reason" placeholder="Optional reason" />
        </label>
        <div class="modal-actions">
          <button type="button" class="btn-outline" data-modal-cancel>Cancel</button>
          <button type="submit" class="btn-primary">Log Overtime</button>
        </div>`
    );
  };

  /**
   * Saves the dispute modal form directly to Google Sheets TimeEntry_Dispute and refreshes.
   */
  const saveDisputeForm = async (data: FormData): Promise<void> => {
    const empId = Number(String(data.get("employeeId") ?? ""));
    const date = String(data.get("date") ?? "").trim();
    const type = String(data.get("disputeType") ?? "Correction").trim();

    if (!Number.isFinite(empId) || !date) {
      setNotice("Dispute requires a valid employee and date.");
      return;
    }

    const row: DisputeRow = {
      Date: date,
      "Employee ID": empId,
      "Time Entry 1": "",
      "Time Entry 2": "",
      "Time Entry 3": "",
      "Time Entry 4": "",
      "Time Entry 5": "",
      "Time Entry 6": "",
      Remarks: type,
    };

    if (type !== "LEAVE") {
      const record = row as unknown as Record<string, unknown>;
      for (let i = 1; i <= SLOT_COUNT; i++) {
        const value = String(data.get(`slot${i}`) ?? "").trim();
        record[`Time Entry ${i}`] = value || "";
      }
    }

    const updatedBy = getUpdatedBy();
    if (editingDisputeIndex !== null && disputes[editingDisputeIndex]) {
      const nextDisputes = disputes.map((item, idx) => (idx === editingDisputeIndex ? row : item));
      setNotice(`Updating dispute for Employee #${empId} on ${date} in Google Sheets...`);
      await PayrollStore.mutateTable({
        action: "replaceTable",
        table: "TimeEntry_Dispute",
        rows: nextDisputes as unknown as Record<string, unknown>[],
        updatedBy,
      });
      disputes = await PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", { forceRefresh: true });
      setNotice(`Dispute for employee ${empId} on ${date} updated in Google Sheets.`);
    } else {
      setNotice(`Logging dispute / leave for Employee #${empId} on ${date} in Google Sheets...`);
      await PayrollStore.mutateTable({
        action: "appendRow",
        table: "TimeEntry_Dispute",
        row: row as unknown as Record<string, unknown>,
        updatedBy,
      });
      disputes = await PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", { forceRefresh: true });
      setNotice(`Dispute / leave logged for employee ${empId} on ${date} in Google Sheets.`);
    }

    closeModal();
    renderAll();
  };

  /**
   * Saves the overtime modal form directly to Google Sheets Overtime and refreshes.
   */
  const saveOtForm = async (data: FormData): Promise<void> => {
    const empId = Number(String(data.get("employeeId") ?? ""));
    const date = String(data.get("date") ?? "").trim();
    const rawHours = Number(String(data.get("hours") ?? ""));
    const reason = String(data.get("reason") ?? "").trim();

    if (!Number.isFinite(empId) || !date || !Number.isFinite(rawHours) || rawHours < 1.0) {
      setNotice("Overtime requires a valid employee, date, and at least 1.0 hour.");
      return;
    }

    const hours = normalizePayableOtHours(rawHours);
    setNotice(`Logging ${formatOvertimeHours(hours)} OT hours for Employee #${empId}...`);
    await PayrollStore.mutateTable({
      action: "appendRow",
      table: "Overtime",
      row: {
        "Employee ID": empId,
        Date: date,
        Hours: hours,
        Remarks: reason,
        Reason: reason,
      },
      updatedBy: getUpdatedBy(),
    });
    overtime = await PayrollStore.getTable<OvertimeRow>("Overtime", { forceRefresh: true });
    setNotice(`Logged ${formatOvertimeHours(hours)} OT hours for employee ${empId} on ${date} in Google Sheets.`);
    closeModal();
    renderAll();
  };

  /**
   * Wires the Finalize DTR button to mark the current cut-off as audited.
   */
  const setupFinalizeDtr = (): void => {
    document.querySelectorAll<HTMLButtonElement>('[data-action="finalize-dtr"]').forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (getActiveRole() === "HR") return;
        if (!window.confirm("Finalize DTR for this cut-off period?")) return;
        try {
          setNotice("Finalizing DTR...");
          const updatedBy = getUpdatedBy();
          await PayrollStore.mutateTable({
            action: "appendRow",
            table: "Updates",
            row: {
              Table: "DTR_Audit",
              UpdatedBy: updatedBy,
              TimeStamp: normalizeTimestamp(new Date()),
            },
            updatedBy,
          });
          setNotice("DTR finalized for cut-off period.");
        } catch (err) {
          setNotice(err instanceof Error ? err.message : "Failed to finalize DTR.");
        }
      });
    });
  };

  /**
   * Wires row-level Fix, Edit, Remove, and OT Remove actions via delegation to Google Sheets.
   */
  const setupRowActions = (): void => {
    document.getElementById("auditFlagsBody")?.addEventListener("click", (event) => {
      const btn = (event.target as HTMLElement).closest("[data-fix-dispute]") as HTMLElement | null;
      if (!btn || getActiveRole() === "HR") return;
      openDisputeModal({
        empId: Number(btn.dataset.emp),
        date: btn.dataset.date,
      });
    });

    document.getElementById("disputesBody")?.addEventListener("click", async (event) => {
      if (getActiveRole() === "HR") return;
      const editBtn = (event.target as HTMLElement).closest(
        "[data-dispute-edit]"
      ) as HTMLElement | null;
      const removeBtn = (event.target as HTMLElement).closest(
        "[data-dispute-remove]"
      ) as HTMLButtonElement | null;

      if (editBtn) {
        const index = Number(editBtn.dataset.disputeEdit);
        const row = disputes[index];
        if (row) {
          openDisputeModal({
            empId: Number(row["Employee ID"]),
            date: normalizeDate(row.Date),
            disputeIndex: index,
          });
        }
        return;
      }

      if (removeBtn) {
        const index = Number(removeBtn.dataset.disputeRemove);
        const row = disputes[index];
        if (
          !row ||
          !window.confirm(
            `Remove dispute for employee ${row["Employee ID"]} on ${normalizeDate(row.Date)}?`
          )
        ) {
          return;
        }
        removeBtn.disabled = true;
        const nextDisputes = disputes.filter((_, idx) => idx !== index);
        setNotice("Removing dispute entry from Google Sheets...");
        try {
          await PayrollStore.mutateTable({
            action: "replaceTable",
            table: "TimeEntry_Dispute",
            rows: nextDisputes as unknown as Record<string, unknown>[],
            updatedBy: getUpdatedBy(),
          });
          disputes = await PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", { forceRefresh: true });
          setNotice("Dispute entry removed from Google Sheets.");
          renderAll();
        } catch (err) {
          removeBtn.disabled = false;
          setNotice(err instanceof Error ? err.message : "Failed to remove dispute entry.");
        }
      }
    });

    document.getElementById("overtimeBody")?.addEventListener("click", async (event) => {
      if (getActiveRole() === "HR") return;
      const removeBtn = (event.target as HTMLElement).closest(
        "[data-ot-remove]"
      ) as HTMLButtonElement | null;
      if (!removeBtn) return;
      const index = Number(removeBtn.dataset.otRemove);
      const row = overtime[index];
      if (
        !row ||
        !window.confirm(
          `Remove overtime for employee ${row["Employee ID"]} on ${normalizeDate(row.Date)}?`
        )
      ) {
        return;
      }
      removeBtn.disabled = true;
      const nextOvertime = overtime.filter((_, idx) => idx !== index);
      setNotice("Removing overtime entry from Google Sheets...");
      try {
        await PayrollStore.mutateTable({
          action: "replaceTable",
          table: "Overtime",
          rows: nextOvertime as unknown as Record<string, unknown>[],
          updatedBy: getUpdatedBy(),
        });
        overtime = await PayrollStore.getTable<OvertimeRow>("Overtime", { forceRefresh: true });
        setNotice("Overtime entry removed from Google Sheets.");
        renderAll();
      } catch (err) {
        removeBtn.disabled = false;
        setNotice(err instanceof Error ? err.message : "Failed to remove overtime entry.");
      }
    });
  };

  /**
   * Synchronizes the active cutoff period with the header dropdown and sessionStorage.
   */
  const syncCutoffPeriod = (explicitPeriod?: string, honorExplicit = false): void => {
    const periodSelect = document.getElementById("periodSelect") as HTMLSelectElement | null;
    let resolved = explicitPeriod && /^\d{4}-\d{2}-(01|16)$/.test(explicitPeriod) ? explicitPeriod : "";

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

  /**
   * Wires filter controls, pagination, modal form, and header sync listeners.
   */
  const setupControls = (): void => {
    setupTabs();
    setupRowActions();
    setupFinalizeDtr();

    document.querySelectorAll<HTMLButtonElement>('[data-action="file-dispute"]').forEach((btn) => {
      btn.addEventListener("click", () => openDisputeModal());
    });
    document.querySelectorAll<HTMLButtonElement>('[data-action="add-ot-record"]').forEach((btn) => {
      btn.addEventListener("click", () => openOtModal());
    });

    document.getElementById("exceptionsOnlyToggle")?.addEventListener("change", () => {
      flagPage = 1;
      renderFlags();
    });
    document.getElementById("flagTypeFilter")?.addEventListener("change", () => {
      flagPage = 1;
      renderFlags();
    });
    document.getElementById("flagSearch")?.addEventListener("input", () => {
      flagPage = 1;
      renderFlags();
    });
    document.getElementById("disputeFilter")?.addEventListener("change", () => {
      disputePage = 1;
      renderDisputes();
    });

    document.getElementById("flagsPrev")?.addEventListener("click", () => {
      flagPage -= 1;
      renderFlags();
    });
    document.getElementById("flagsNext")?.addEventListener("click", () => {
      flagPage += 1;
      renderFlags();
    });
    document.getElementById("flagsPageSize")?.addEventListener("change", (event) => {
      flagPageSize = Number((event.target as HTMLSelectElement).value) || 10;
      flagPage = 1;
      renderFlags();
    });

    document.getElementById("disputesPrev")?.addEventListener("click", () => {
      disputePage -= 1;
      renderDisputes();
    });
    document.getElementById("disputesNext")?.addEventListener("click", () => {
      disputePage += 1;
      renderDisputes();
    });
    document.getElementById("disputesPageSize")?.addEventListener("change", (event) => {
      disputePageSize = Number((event.target as HTMLSelectElement).value) || 10;
      disputePage = 1;
      renderDisputes();
    });

    document.getElementById("overtimePrev")?.addEventListener("click", () => {
      otPage -= 1;
      renderOvertime();
    });
    document.getElementById("overtimeNext")?.addEventListener("click", () => {
      otPage += 1;
      renderOvertime();
    });
    document.getElementById("overtimePageSize")?.addEventListener("change", (event) => {
      otPageSize = Number((event.target as HTMLSelectElement).value) || 10;
      otPage = 1;
      renderOvertime();
    });

    document.getElementById("auditModalClose")?.addEventListener("click", () => closeModal());
    modalBackdrop?.addEventListener("click", (event) => {
      if (event.target === modalBackdrop) closeModal();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && modalBackdrop && !modalBackdrop.hidden) {
        closeModal();
      }
    });
    modalForm?.addEventListener("change", (event) => {
      const target = event.target as HTMLElement;
      if (target.id !== "disputeTypeSelect") return;
      const slotFields = document.getElementById("disputeSlotFields");
      if (slotFields) slotFields.hidden = (target as HTMLSelectElement).value === "LEAVE";
    });
    modalForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!modalForm) return;
      const submitBtn = modalForm.querySelector<HTMLButtonElement>('button[type="submit"]');
      const originalText = submitBtn?.textContent || "Save";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Saving...";
      }
      try {
        const data = new FormData(modalForm);
        if (modalKind === "dispute") await saveDisputeForm(data);
        else if (modalKind === "overtime") await saveOtForm(data);
      } catch (err) {
        setNotice(`Write failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      }
    });

    const handlePeriod = (period?: string, honorExplicit = false): void => {
      syncCutoffPeriod(period, honorExplicit);
      flagPage = 1;
      disputePage = 1;
      otPage = 1;
      renderAll();
    };

    document.addEventListener("periodchange", (event) => {
      handlePeriod((event as CustomEvent<{ period?: string }>).detail?.period, true);
    });
    document.addEventListener("headerready", () => {
      handlePeriod();
    });
  };

  /**
   * Loads live Google Sheets tables via PayrollStore and renders all tabs.
   */
  const reload = async (): Promise<void> => {
    setNotice("Loading audit data from Google Sheets...");
    try {
      const settled = await Promise.allSettled([
        PayrollStore.getTable<EmployeeRow>("Employees", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            employees = freshRows as EmployeeRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<TimeEntryRow>("Time_Entries", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            timeEntries = freshRows as TimeEntryRow[];
            syncCutoffPeriod();
            renderAll();
          },
        }),
        PayrollStore.getTable<DisputeRow>("TimeEntry_Dispute", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            disputes = freshRows as DisputeRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<OvertimeRow>("Overtime", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            overtime = freshRows as OvertimeRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<ScheduleTemplateRow>("Schedules", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            templates = freshRows as ScheduleTemplateRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<ScheduleHistoryRow>("Schedule_History", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            history = freshRows as ScheduleHistoryRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<CustomBreakRow>("Custom_Breaks", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            breaks = freshRows as CustomBreakRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<HolidayRow>("Holidays", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            holidays = freshRows as HolidayRow[];
            renderAll();
          },
        }),
        PayrollStore.getTable<SettingRow>("Settings", {
          forceRefresh: false,
          onRevalidated: (freshRows) => {
            settings = freshRows as SettingRow[];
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
      employees = settledValue<EmployeeRow>(settled[0] as PromiseSettledResult<EmployeeRow[]>, "Employees");
      timeEntries = settledValue<TimeEntryRow>(settled[1] as PromiseSettledResult<TimeEntryRow[]>, "Time_Entries");
      disputes = settledValue<DisputeRow>(
        settled[2] as PromiseSettledResult<DisputeRow[]>,
        "TimeEntry_Dispute"
      );
      overtime = settledValue<OvertimeRow>(settled[3] as PromiseSettledResult<OvertimeRow[]>, "Overtime");
      templates = settledValue<ScheduleTemplateRow>(
        settled[4] as PromiseSettledResult<ScheduleTemplateRow[]>,
        "Schedules"
      );
      history = settledValue<ScheduleHistoryRow>(
        settled[5] as PromiseSettledResult<ScheduleHistoryRow[]>,
        "Schedule_History"
      );
      breaks = settledValue<CustomBreakRow>(
        settled[6] as PromiseSettledResult<CustomBreakRow[]>,
        "Custom_Breaks"
      );
      holidays = settledValue<HolidayRow>(settled[7] as PromiseSettledResult<HolidayRow[]>, "Holidays");
      settings = settledValue<SettingRow>(settled[8] as PromiseSettledResult<SettingRow[]>, "Settings");

      syncCutoffPeriod();
      renderAll();
      if (failedTables.length > 0) {
        setNotice(
          `Loaded ${auditRows.length} audited employee-days for ${getCutoffLabel(cutoffKey)} cutoff, but these tables failed to load: ${failedTables.join(", ")}.`
        );
      } else {
        setNotice(
          `Loaded ${auditRows.length} audited employee-days for ${getCutoffLabel(cutoffKey)} cutoff (${disputes.length} disputes, ${overtime.length} overtime rows).`
        );
      }
    } catch (err) {
      renderAll();
      setNotice(err instanceof Error ? err.message : "Failed to load DTR Audit data.");
    }
  };

  setupControls();
  await reload();
}

requireAuth();
void initDtrAudit();
initTheme();