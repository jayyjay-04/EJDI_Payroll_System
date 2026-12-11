import { PayrollStore } from "../../shared/store.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { formatEmployeeName, normalizeComponentType, normalizeDate, normalizeTime24, normalizeTimestamp, } from "../../shared/dateUtils.js";
import { initTheme } from "../../shared/theme.js";
const ANTI_SPAM_MINUTES = 10;
const SLOT_COUNT = 6;
const DEFAULT_BREAK1_MINS = 60;
const DEFAULT_BREAK2_MINS = 20;
const STANDARD_WORK_DAYS_PER_MONTH = 22;
const DEMO_STATE_KEY = "ejdi_demo_state";
const PERIOD_STORAGE_KEY = "ejdi_period";
const DEFAULT_SHIFT_WINDOW = {
    startMinutes: 480,
    endMinutes: 1020,
    overnight: false,
    graceMinutes: 0,
};
const php = (n) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function round2(n) {
    return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
function getSetting(settings, key, fallback) {
    const row = settings.find((s) => String(s.Parameter).trim() === key);
    const v = row ? Number(row.Value) : NaN;
    return Number.isFinite(v) ? v : fallback;
}
function getRateSetting(settings, key, fallback) {
    const value = getSetting(settings, key, fallback);
    return value > 1 ? value / 100 : value;
}
function to24h(raw) {
    const text = String(raw ?? "").trim();
    if (!text)
        return "";
    if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?$/i.test(text))
        return normalizeTime24(text);
    return normalizeTime24(normalizeTimestamp(text));
}
function timeToMinutes(time) {
    const parts = time.split(":");
    return Number(parts[0]) * 60 + Number(parts[1]);
}
function tokenToMinutes(hoursRaw, minutesRaw, periodRaw) {
    let hours = Number(hoursRaw);
    const period = String(periodRaw ?? "").toUpperCase();
    if (period === "PM" && hours < 12)
        hours += 12;
    if (period === "AM" && hours === 12)
        hours = 0;
    return hours * 60 + Number(minutesRaw);
}
function parseScheduleCell(cell) {
    const text = String(cell ?? "").trim();
    if (!text)
        return null;
    const upper = text.toUpperCase();
    if (upper.includes("REST") ||
        upper.includes("DAY OFF") ||
        /\bOFF\b/.test(upper) ||
        upper.includes("NO WORK")) {
        return null;
    }
    const matches = Array.from(text.matchAll(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/gi));
    if (matches.length < 2)
        return null;
    const startMinutes = tokenToMinutes(matches[0][1], matches[0][2], matches[0][4]);
    let endMinutes = tokenToMinutes(matches[1][1], matches[1][2], matches[1][4]);
    if (!Number.isFinite(startMinutes) || !Number.isFinite(endMinutes))
        return null;
    const overnight = endMinutes <= startMinutes;
    if (overnight)
        endMinutes += 1440;
    return { startMinutes, endMinutes, overnight };
}
function isWithinWindow(fromRaw, toRaw, dateStr) {
    const from = normalizeDate(fromRaw ?? "");
    const to = normalizeDate(toRaw ?? "");
    if (from && dateStr < from)
        return false;
    if (to && dateStr > to)
        return false;
    return true;
}
function weekdayName(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    return names[new Date(y, m - 1, d).getDay()];
}
function windowFromTemplate(template, dateStr) {
    const cell = template[weekdayName(dateStr)];
    const parsed = parseScheduleCell(cell);
    if (!parsed)
        return null;
    const grace = Number(template["Grace Period"] ?? 0);
    return { ...parsed, graceMinutes: Number.isFinite(grace) && grace > 0 ? grace : 0 };
}
function resolveScheduleWindow(emp, dateStr, templatesById, historyByEmp) {
    const employeeId = Number(emp["Employee ID"]);
    const history = (historyByEmp.get(employeeId) ?? [])
        .filter((h) => isWithinWindow(h.Effective_From, h.Effective_To, dateStr))
        .sort((a, b) => normalizeDate(b.Effective_From).localeCompare(normalizeDate(a.Effective_From)));
    for (const row of history) {
        const template = templatesById.get(String(row["Schedule ID"] ?? "").trim());
        if (template)
            return windowFromTemplate(template, dateStr);
    }
    const base = String(emp.Base_Schedule ?? "").trim();
    const baseTemplate = templatesById.get(base);
    if (baseTemplate)
        return windowFromTemplate(baseTemplate, dateStr);
    const direct = parseScheduleCell(base);
    if (direct)
        return { ...direct, graceMinutes: 0 };
    return DEFAULT_SHIFT_WINDOW;
}
function resolveCustomBreak(employeeId, dateStr, breaksByEmp) {
    const active = (breaksByEmp.get(employeeId) ?? [])
        .filter((b) => isWithinWindow(b.Effective_From, b.Effective_To, dateStr))
        .sort((a, b) => normalizeDate(b.Effective_From).localeCompare(normalizeDate(a.Effective_From)));
    const row = active[0];
    if (!row)
        return null;
    const break1 = Number(row["Break 1 Mins"] ?? 0);
    const break2 = Number(row["Break 2 Mins"] ?? 0);
    return {
        break1Mins: Number.isFinite(break1) && break1 > 0 ? break1 : 0,
        break2Mins: Number.isFinite(break2) && break2 > 0 ? break2 : 0,
    };
}
function applyAntiSpamFilter(punches) {
    const filtered = [];
    let lastMinutes = null;
    for (const punch of punches) {
        const minutes = timeToMinutes(punch);
        if (!Number.isFinite(minutes))
            continue;
        if (lastMinutes !== null && minutes - lastMinutes < ANTI_SPAM_MINUTES)
            continue;
        filtered.push(punch);
        lastMinutes = minutes;
    }
    return filtered;
}
function addDays(dateStr, delta) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const date = new Date(y, m - 1, d + delta);
    const yy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
}
function getCutoffRange(key) {
    const [y, m, d] = key.split("-");
    const startDay = d === "01" ? 1 : 16;
    const endDay = d === "01" ? 15 : new Date(Number(y), Number(m), 0).getDate();
    return {
        start: `${y}-${m}-${String(startDay).padStart(2, "0")}`,
        end: `${y}-${m}-${String(endDay).padStart(2, "0")}`,
    };
}
function getCurrentCutoffKey() {
    const today = normalizeDate(new Date());
    const day = Number(today.slice(8, 10));
    return day <= 15 ? `${today.slice(0, 7)}-01` : `${today.slice(0, 7)}-16`;
}
function getCutoffLabel(key) {
    const [y, m, d] = key.split("-");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mi = Number(m) - 1;
    if (d === "01")
        return `${months[mi]} 1 – 15, ${y}`;
    const lastDay = new Date(Number(y), mi + 1, 0).getDate();
    return `${months[mi]} 16 – ${lastDay}, ${y}`;
}
function readDemoOverlay() {
    try {
        const raw = localStorage.getItem(DEMO_STATE_KEY);
        if (!raw)
            return {};
        return JSON.parse(raw);
    }
    catch {
        return {};
    }
}
function computePayslipRows(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffKey, cutoffStart, cutoffEnd) {
    const sssRate = getRateSetting(settings, "SSS_Rate", 0.12);
    const phRate = getRateSetting(settings, "PhilHealth_Rate", 0.05);
    const piRate = getRateSetting(settings, "PagIBIG_Rate", 0.02);
    const otMult = getSetting(settings, "OT_Multiplier", 1.25);
    const regHolidayPrem = getRateSetting(settings, "Regular_Holiday_Rate", 1.0);
    const specHolidayPrem = getRateSetting(settings, "Special_Holiday_Rate", 0.3);
    const isFirstCutoff = cutoffKey.endsWith("-01");
    const templatesById = new Map();
    for (const t of templates) {
        templatesById.set(String(t["Schedule ID"] ?? "").trim(), t);
    }
    const historyByEmp = new Map();
    for (const h of history) {
        const id = Number(h["Employee ID"]);
        if (!Number.isFinite(id))
            continue;
        const list = historyByEmp.get(id) ?? [];
        list.push(h);
        historyByEmp.set(id, list);
    }
    const breaksByEmp = new Map();
    for (const b of breaks) {
        const id = Number(b["Employee ID"]);
        if (!Number.isFinite(id))
            continue;
        const list = breaksByEmp.get(id) ?? [];
        list.push(b);
        breaksByEmp.set(id, list);
    }
    const holidayByDate = new Map();
    for (const hol of holidays) {
        const date = normalizeDate(hol.Date);
        if (date)
            holidayByDate.set(date, hol);
    }
    const punchesByEmpDate = new Map();
    for (const entry of timeEntries) {
        const id = Number(entry["Employee ID"]);
        const date = normalizeDate(entry["Time Entry"]);
        if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd)
            continue;
        if (!punchesByEmpDate.has(id))
            punchesByEmpDate.set(id, new Map());
        const byDate = punchesByEmpDate.get(id);
        const list = byDate.get(date) ?? [];
        list.push(String(entry["Time Entry"] ?? ""));
        byDate.set(date, list);
    }
    const disputesByEmpDate = new Map();
    for (const disp of disputes) {
        const id = Number(disp["Employee ID"]);
        const date = normalizeDate(disp.Date);
        if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd)
            continue;
        if (!disputesByEmpDate.has(id))
            disputesByEmpDate.set(id, new Map());
        const byDate = disputesByEmpDate.get(id);
        const list = byDate.get(date) ?? [];
        list.push(disp);
        byDate.set(date, list);
    }
    const compByEmp = new Map();
    for (const c of compensation) {
        const id = Number(c["Employee ID"]);
        if (!Number.isFinite(id))
            continue;
        if (!compByEmp.has(id))
            compByEmp.set(id, []);
        compByEmp.get(id).push(c);
    }
    const otByEmp = new Map();
    for (const o of overtime) {
        const id = Number(o["Employee ID"]);
        const date = normalizeDate(o.Date);
        if (!Number.isFinite(id) || !date || date < cutoffStart || date > cutoffEnd)
            continue;
        const hrs = Number(o.Hours ?? 0);
        if (Number.isFinite(hrs) && hrs > 0) {
            otByEmp.set(id, (otByEmp.get(id) ?? 0) + hrs);
        }
    }
    const active = employees.filter((e) => !e.Status || String(e.Status ?? "").trim() === "Active");
    const rows = [];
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
            const effDate = normalizeDate(c.Effective_Date ?? "");
            if (effDate && effDate > cutoffEnd)
                continue;
            const amt = Number(c.Amount ?? 0);
            if (!Number.isFinite(amt) || amt === 0)
                continue;
            const desc = String(c.Description ?? "").toLowerCase();
            const freq = String(c.Frequency ?? "").trim().toLowerCase();
            const type = normalizeComponentType(c.Type);
            if (freq.includes("first") && !isFirstCutoff)
                continue;
            if (freq.includes("second") && isFirstCutoff)
                continue;
            const isPerCutoff = freq === "" ||
                freq.includes("semi") ||
                freq.includes("cutoff") ||
                freq.includes("per pay") ||
                freq.includes("first") ||
                freq.includes("second");
            const periodFactor = isPerCutoff ? 1 : freq.includes("daily") ? 0 : 0.5;
            if (type === "DEDUCT") {
                if (freq.includes("daily"))
                    dailyDeductionRate += amt;
                else
                    otherDeductions += amt * periodFactor;
                continue;
            }
            if (desc.includes("basic") || desc.includes("salary")) {
                if (freq.includes("daily") ||
                    (!isPerCutoff && !freq.includes("month") && amt < 3000)) {
                    dailyBasic += amt;
                }
                else if (isPerCutoff) {
                    semiMonthlyBasic += amt;
                }
                else {
                    monthlyBasic += amt;
                }
            }
            else if (freq.includes("daily")) {
                dailyAllowanceRate += amt;
            }
            else {
                periodAllowances += amt * periodFactor;
            }
        }
        if (monthlyBasic === 0 && semiMonthlyBasic === 0 && dailyBasic === 0 && comps.length > 0) {
            const fallbackAmt = comps
                .filter((c) => normalizeComponentType(c.Type) === "ADD")
                .reduce((s, c) => s + Number(c.Amount ?? 0), 0);
            if (fallbackAmt > 0 && fallbackAmt < 3000)
                dailyBasic = fallbackAmt;
            else
                monthlyBasic = fallbackAmt;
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
            const isLeave = dayDisputes.some((r) => String(r.Remarks ?? "").trim().toUpperCase() === "LEAVE");
            const correctionRows = dayDisputes.filter((r) => String(r.Remarks ?? "").trim().toUpperCase() === "CORRECTION");
            const correctionTimes = [];
            for (const row of correctionRows) {
                for (let i = 1; i <= SLOT_COUNT; i++) {
                    const val = row[`Time Entry ${i}`];
                    if (val !== null && val !== undefined && String(val).trim() !== "") {
                        correctionTimes.push(String(val));
                    }
                }
            }
            const rawTimes = punchesByEmpDate.get(id)?.get(date) ?? [];
            const sourceTimes = correctionTimes.length > 0 ? correctionTimes : rawTimes;
            const punches = applyAntiSpamFilter(sourceTimes.map(to24h).filter((t) => t.includes(":")).sort()).slice(0, SLOT_COUNT);
            if (schedule)
                scheduledDays += 1;
            const isWorked = isLeave || punches.length > 0;
            if (isWorked)
                workedDays += 1;
            if (schedule && !isLeave && punches.length > 0) {
                const lateMins = Math.max(0, timeToMinutes(punches[0]) - (schedule.startMinutes + schedule.graceMinutes));
                let undertimeMins = 0;
                if (!schedule.overnight) {
                    undertimeMins = Math.max(0, schedule.endMinutes - timeToMinutes(punches[punches.length - 1]));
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
                    if (outPunch === undefined || inPunch === undefined)
                        continue;
                    const over = timeToMinutes(inPunch) - timeToMinutes(outPunch) - pair.allowed;
                    if (over > 0)
                        overbreakMins += over;
                }
                totalPenaltyMins += lateMins + undertimeMins + overbreakMins;
            }
            const holiday = holidayByDate.get(date);
            if (holiday) {
                const holType = String(holiday.Type ?? "").trim().toLowerCase();
                if (holType.includes("regular")) {
                    if (punches.length > 0 && !isLeave)
                        holidayFactorTotal += regHolidayPrem;
                    else if (prevWorked)
                        holidayFactorTotal += regHolidayPrem;
                }
                else if (holType.includes("special") && punches.length > 0 && !isLeave) {
                    holidayFactorTotal += specHolidayPrem;
                }
            }
            prevWorked = isWorked;
        }
        const fullCutoffBasic = semiMonthlyBasic > 0
            ? semiMonthlyBasic
            : monthlyBasic > 0
                ? monthlyBasic / 2
                : dailyBasic * scheduledDays;
        const effectiveDailyRate = dailyBasic > 0
            ? dailyBasic
            : monthlyBasic > 0
                ? monthlyBasic / STANDARD_WORK_DAYS_PER_MONTH
                : scheduledDays > 0
                    ? fullCutoffBasic / scheduledDays
                    : 0;
        const attendanceRatio = scheduledDays > 0 ? Math.min(1, workedDays / scheduledDays) : workedDays > 0 ? 1 : 0;
        const basic = round2(dailyBasic > 0 ? dailyBasic * workedDays : fullCutoffBasic * attendanceRatio);
        const hourlyRate = effectiveDailyRate / 8;
        const otHours = otByEmp.get(id) ?? 0;
        const otPay = round2(otHours * hourlyRate * otMult);
        const holidayPay = round2(holidayFactorTotal * effectiveDailyRate);
        const holidayOt = round2(holidayPay + otPay);
        const allowances = round2(periodAllowances + dailyAllowanceRate * workedDays);
        const gross = round2(basic + holidayOt + allowances);
        const sss = round2(basic * sssRate);
        const philhealth = round2(basic * phRate);
        const pagibig = round2(basic * piRate);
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
        });
    }
    return rows;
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
        const overlay = readDemoOverlay();
        const lockedRun = (overlay.lockedRuns ?? []).find((r) => r.cutoffKey === cutoffKey);
        const liveRows = computePayslipRows(employees, compensation, settings, overtime, timeEntries, disputes, templates, history, breaks, holidays, cutoffKey, cutoffStart, cutoffEnd);
        if (lockedRun && lockedRun.rows.length > 0) {
            const liveById = new Map(liveRows.map((r) => [r.employeeId, r]));
            payslipRows = lockedRun.rows.map((lr) => {
                const base = liveById.get(Number(lr.employeeId));
                return {
                    employeeId: Number(lr.employeeId),
                    name: formatEmployeeName(lr.name),
                    days: Number(lr.days ?? base?.days ?? 0),
                    scheduledDays: Number(lr.scheduledDays ?? base?.scheduledDays ?? 0),
                    basic: Number(lr.basic ?? base?.basic ?? 0),
                    holidayPay: Number(lr.holidayPay ?? base?.holidayPay ?? 0),
                    otPay: Number(lr.otPay ?? base?.otPay ?? 0),
                    holidayOt: Number(lr.holidayOt ?? base?.holidayOt ?? 0),
                    allowances: Number(lr.allowances ?? base?.allowances ?? 0),
                    gross: round2(Number(lr.basic ?? base?.basic ?? 0) +
                        Number(lr.holidayOt ?? base?.holidayOt ?? 0) +
                        Number(lr.allowances ?? base?.allowances ?? 0)),
                    sss: Number(lr.sss ?? base?.sss ?? 0),
                    philhealth: Number(lr.philhealth ?? base?.philhealth ?? 0),
                    pagibig: Number(lr.pagibig ?? base?.pagibig ?? 0),
                    statutory: Number(lr.statutory ?? base?.statutory ?? 0),
                    dtrMinuteDeduction: Number(lr.dtrMinuteDeduction ?? base?.dtrMinuteDeduction ?? 0),
                    otherDeductions: Number(lr.otherDeductions ?? base?.otherDeductions ?? 0),
                    dtrDeduction: Number(lr.dtrDeduction ?? base?.dtrDeduction ?? 0),
                    totalDeductions: round2(Number(lr.statutory ?? base?.statutory ?? 0) +
                        Number(lr.dtrDeduction ?? base?.dtrDeduction ?? 0)),
                    net: Number(lr.net ?? base?.net ?? 0),
                };
            });
            isLockedSource = true;
        }
        else {
            payslipRows = liveRows;
            isLockedSource = false;
        }
        const badge = document.getElementById("reportsCutoffBadge");
        if (badge)
            badge.textContent = getCutoffLabel(cutoffKey);
        const sourceTag = document.getElementById("payslipSourceTag");
        if (sourceTag) {
            sourceTag.textContent = isLockedSource ? "Locked Run · PDF Ready" : "Live Draft · PDF Ready";
        }
    };
    const renderGeneratedPayroll = () => {
        const tbody = document.getElementById("generatedPayrollBody");
        if (!tbody)
            return;
        const overlayRuns = (readDemoOverlay().lockedRuns ?? []).map((r) => {
            const digits = normalizeTimestamp(r.timeStamp).replace(/\D/g, "").slice(0, 12);
            const ssid = digits.length === 12 ? `RUN-${digits.slice(0, 8)}-${digits.slice(8, 12)}` : r.cutoffLabel;
            return {
                TimeStamp: r.timeStamp,
                SSID: ssid,
                actionBy: r.actionBy,
            };
        });
        const combined = [...overlayRuns, ...generated];
        const sortType = runsSortKey === "TimeStamp" ? "date" : "string";
        const sorted = sortRows(combined, (r) => r[runsSortKey], runsSortDir, sortType);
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
            actionBy: r.actionBy ?? r.ActionBy ?? "System",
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
    const syncCutoffPeriod = (explicitPeriod, honorExplicit = false) => {
        const periodSelect = document.getElementById("periodSelect");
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
                .map((d) => Number(d.slice(8, 10)) <= 15 ? `${d.slice(0, 7)}-01` : `${d.slice(0, 7)}-16`))).sort()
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
        const entry = {
            TimeStamp: normalizeTimestamp(new Date()),
            actionBy: "Payroll Officer",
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
            updatedBy: "Payroll Officer",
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
                        const overlay = readDemoOverlay();
                        employees = overlay.employees ?? fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Compensation", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        compensation = overlay.compensation ?? fresh;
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
                        const overlay = readDemoOverlay();
                        overtime = overlay.overtime ?? fresh;
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Time_Entries", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        timeEntries = overlay.timeEntries ?? fresh;
                        syncCutoffPeriod();
                        renderAll();
                    },
                }),
                PayrollStore.getTable("TimeEntry_Dispute", {
                    forceRefresh,
                    onRevalidated: (fresh) => {
                        const overlay = readDemoOverlay();
                        disputes = overlay.disputes ?? fresh;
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
            const gpData = settledValue(settled[0], "Generated_Payroll");
            const updData = settledValue(settled[1], "Updates");
            const logData = settledValue(settled[2], "Logs");
            const empData = settledValue(settled[3], "Employees");
            const compData = settledValue(settled[4], "Compensation");
            const setData = settledValue(settled[5], "Settings");
            const otData = settledValue(settled[6], "Overtime");
            const teData = settledValue(settled[7], "Time_Entries");
            const dispData = settledValue(settled[8], "TimeEntry_Dispute");
            const schedData = settledValue(settled[9], "Schedules");
            const histData = settledValue(settled[10], "Schedule_History");
            const breakData = settledValue(settled[11], "Custom_Breaks");
            const holData = settledValue(settled[12], "Holidays");
            const overlay = readDemoOverlay();
            generated = gpData;
            updates = updData;
            logs = logData;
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
    document.addEventListener("periodchange", (event) => {
        handlePeriod(event.detail?.period, true);
    });
    document.addEventListener("headerready", () => {
        handlePeriod();
    });
    await reload();
}
void initReportsPayslips();
initTheme();
