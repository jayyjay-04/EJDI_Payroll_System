import { PayrollStore } from "../../shared/store.js";
import { formatEmployeeName, normalizeDate } from "../../shared/dateUtils.js";
/**
 * Formats an overtime hour value for display.
 */
function formatOvertimeHours(hours) {
    const num = Number(hours ?? 0);
    return num.toFixed(2);
}
/**
 * Renders the audit flags table body with optional search filtering.
 */
function renderFlags(rows) {
    const tbody = document.getElementById("auditFlagsBody");
    if (!tbody)
        return;
    tbody.innerHTML = rows
        .map((r) => `
        <tr>
          <td class="mono">${r.employeeId}</td>
          <td><strong>${r.name}</strong></td>
          <td class="mono">${r.date}</td>
          <td class="mono">${r.schedule}</td>
          <td><span class="pill pill-outline">${r.flagType}</span></td>
          <td class="num">${r.minutes !== null ? r.minutes : "—"}</td>
          <td><span class="pill pill-dark">${r.resolution}</span></td>
        </tr>`)
        .join("");
}
/**
 * Renders the TimeEntry_Dispute table body with optional remarks filter.
 */
function renderDisputes(rows, filterValue) {
    const tbody = document.getElementById("disputesBody");
    if (!tbody)
        return;
    const filtered = rows.filter((d) => filterValue === "ALL" || String(d.Remarks ?? "").trim() === filterValue);
    tbody.innerHTML = filtered
        .map((d) => `
        <tr>
          <td class="mono">${normalizeDate(d.Date)}</td>
          <td class="mono">${d["Employee ID"]}</td>
          <td class="mono">${d["Time Entry 1"] || "—"}</td>
          <td class="mono">${d["Time Entry 2"] || "—"}</td>
          <td class="mono">${d["Time Entry 3"] || "—"}</td>
          <td class="mono">${d["Time Entry 4"] || "—"}</td>
          <td class="mono">${d["Time Entry 5"] || "—"}</td>
          <td class="mono">${d["Time Entry 6"] || "—"}</td>
          <td><span class="pill ${String(d.Remarks ?? "").trim() === "LEAVE" ? "pill-dark" : "pill-outline"}">${d.Remarks}</span></td>
        </tr>`)
        .join("");
}
/**
 * Renders the Overtime table body.
 */
function renderOvertime(rows, employees) {
    const tbody = document.getElementById("overtimeBody");
    if (!tbody)
        return;
    const nameById = new Map();
    for (const emp of employees) {
        nameById.set(emp["Employee ID"], formatEmployeeName(emp.Name));
    }
    tbody.innerHTML = rows
        .map((r) => {
        const name = nameById.get(r["Employee ID"]) ?? String(r["Employee ID"]);
        return `
          <tr>
            <td class="mono">${r["Employee ID"]}</td>
            <td><strong>${name}</strong></td>
            <td class="mono">${normalizeDate(r.Date)}</td>
            <td class="num"><strong>${formatOvertimeHours(r.Hours)}</strong></td>
            <td class="mono">1.25×</td>
          </tr>`;
    })
        .join("");
}
/**
 * Populates the KPI strip with live counts from the loaded data.
 */
function populateKpis(flags, disputes, overtime) {
    const flagEl = document.getElementById("flaggedShiftsValue");
    const disputeEl = document.getElementById("disputeCountValue");
    const otEl = document.getElementById("overtimeCountValue");
    if (flagEl)
        flagEl.textContent = String(flags.length);
    if (disputeEl)
        disputeEl.textContent = String(disputes.length);
    if (otEl)
        otEl.textContent = String(overtime.length);
}
/**
 * Sets up tab switching between Flags, Disputes, and Overtime views.
 */
function setupTabs() {
    const tabButtons = document.querySelectorAll(".tab-btn[data-tab]");
    const panels = document.querySelectorAll("[data-tab-panel]");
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
}
/**
 * Wires the File Dispute / Leave button to open a prompt for a new dispute row.
 */
function setupFileDispute(noticeEl, reload) {
    const btn = document.querySelector('[data-action="file-dispute"]');
    if (!btn)
        return;
    btn.addEventListener("click", async () => {
        const date = window.prompt("Enter Date (YYYY-MM-DD):");
        if (!date)
            return;
        const empId = window.prompt("Enter Employee ID:");
        if (!empId)
            return;
        const remarks = window.prompt("Enter Remarks (Correction or LEAVE):", "Correction");
        if (!remarks || !["Correction", "LEAVE"].includes(remarks.trim())) {
            if (noticeEl)
                noticeEl.textContent = "Invalid Remarks. Allowed: Correction, LEAVE.";
            return;
        }
        const newRow = {
            Date: date.trim(),
            "Employee ID": Number(empId.trim()),
            "Time Entry 1": null,
            "Time Entry 2": null,
            "Time Entry 3": null,
            "Time Entry 4": null,
            "Time Entry 5": null,
            "Time Entry 6": null,
            Remarks: remarks.trim(),
        };
        try {
            if (noticeEl)
                noticeEl.textContent = "Filing dispute / leave...";
            await PayrollStore.mutateTable({
                action: "appendRow",
                table: "TimeEntry_Dispute",
                row: newRow,
                updatedBy: "Payroll Officer",
            });
            if (noticeEl)
                noticeEl.textContent = "Dispute / leave filed. Reloading...";
            await reload();
        }
        catch (err) {
            if (noticeEl) {
                noticeEl.textContent = err instanceof Error ? err.message : "Failed to file dispute.";
            }
        }
    });
}
/**
 * Wires the Finalize DTR button to mark the current cut-off as audited.
 */
function setupFinalizeDtr(noticeEl) {
    const btn = document.querySelector('[data-action="finalize-dtr"]');
    if (!btn)
        return;
    btn.addEventListener("click", async () => {
        if (!window.confirm("Finalize DTR for this cut-off period?"))
            return;
        try {
            if (noticeEl)
                noticeEl.textContent = "Finalizing DTR...";
            await PayrollStore.mutateTable({
                action: "appendRow",
                table: "Updates",
                row: {
                    Table: "DTR_Audit",
                    UpdatedBy: "Payroll Officer",
                    TimeStamp: new Date().toISOString(),
                },
                updatedBy: "Payroll Officer",
            });
            if (noticeEl)
                noticeEl.textContent = "DTR finalized for cut-off period.";
        }
        catch (err) {
            if (noticeEl) {
                noticeEl.textContent = err instanceof Error ? err.message : "Failed to finalize DTR.";
            }
        }
    });
}
/**
 * Wires the Add Approved OT button to append a new overtime record.
 */
function setupAddOtRecord(noticeEl, reload) {
    const btn = document.querySelector('[data-action="add-ot-record"]');
    if (!btn)
        return;
    btn.addEventListener("click", async () => {
        const empId = window.prompt("Enter Employee ID:");
        if (!empId)
            return;
        const date = window.prompt("Enter Date (YYYY-MM-DD):");
        if (!date)
            return;
        const hours = window.prompt("Enter Overtime Hours:");
        if (!hours || isNaN(Number(hours))) {
            if (noticeEl)
                noticeEl.textContent = "Invalid overtime hours.";
            return;
        }
        const newRow = {
            "Employee ID": Number(empId.trim()),
            Date: date.trim(),
            Hours: Number(hours.trim()),
        };
        try {
            if (noticeEl)
                noticeEl.textContent = "Adding overtime record...";
            await PayrollStore.mutateTable({
                action: "appendRow",
                table: "Overtime",
                row: newRow,
                updatedBy: "Payroll Officer",
            });
            if (noticeEl)
                noticeEl.textContent = "Overtime record added. Reloading...";
            await reload();
        }
        catch (err) {
            if (noticeEl) {
                noticeEl.textContent = err instanceof Error ? err.message : "Failed to add overtime record.";
            }
        }
    });
}
/**
 * Initializes the Stage 3 DTR Audit module and binds live Google Sheets tables.
 */
async function initDtrAudit() {
    const notice = document.getElementById("auditNotice");
    const setNotice = (message) => {
        if (notice)
            notice.textContent = message;
    };
    setNotice("Loading audit data from Google Sheets...");
    let flags = [];
    let disputes = [];
    let overtime = [];
    let employees = [];
    const reload = async () => {
        setNotice("Loading audit data from Google Sheets...");
        try {
            const [disputeData, otData, empData] = await Promise.all([
                PayrollStore.getTable("TimeEntry_Dispute", {
                    forceRefresh: false,
                    onRevalidated: (freshRows) => {
                        disputes = freshRows;
                        renderDisputes(disputes, document.getElementById("disputeFilter")?.value || "ALL");
                    },
                }),
                PayrollStore.getTable("Overtime", {
                    forceRefresh: false,
                    onRevalidated: (freshRows) => {
                        overtime = freshRows;
                        renderOvertime(overtime, employees);
                    },
                }),
                PayrollStore.getTable("Employees", {
                    forceRefresh: false,
                    onRevalidated: (freshRows) => {
                        employees = freshRows;
                        renderOvertime(overtime, employees);
                    },
                }),
            ]);
            disputes = disputeData;
            overtime = otData;
            employees = empData;
            flags = disputes.map((d) => {
                const hasEntry = ["Time Entry 1", "Time Entry 2", "Time Entry 3", "Time Entry 4", "Time Entry 5", "Time Entry 6"].some((key) => String(d[key] ?? "").trim() !== "");
                const isLeave = String(d.Remarks ?? "").trim() === "LEAVE";
                const employeeId = d["Employee ID"];
                const name = formatEmployeeName(employees.find((e) => e["Employee ID"] === employeeId)?.Name ?? String(employeeId));
                const date = normalizeDate(d.Date);
                let flagType = "Missing Punch";
                let minutes = null;
                let resolution = "Needs Correction";
                if (isLeave) {
                    flagType = "Paid LEAVE";
                    minutes = 0;
                    resolution = "Exempt";
                }
                else if (!hasEntry) {
                    flagType = "Missing Punch";
                    minutes = null;
                    resolution = "Needs Correction";
                }
                return { employeeId, name, date, schedule: "Default", flagType, minutes, resolution };
            });
            populateKpis(flags, disputes, overtime);
            renderFlags(flags);
            renderDisputes(disputes, document.getElementById("disputeFilter")?.value || "ALL");
            renderOvertime(overtime, employees);
            setNotice(`Loaded ${disputes.length} disputes, ${overtime.length} overtime records, ${flags.length} audit flags.`);
        }
        catch (err) {
            setNotice(err instanceof Error ? err.message : "Failed to load DTR Audit data.");
        }
    };
    await reload();
    setupTabs();
    setupFileDispute(notice, reload);
    setupFinalizeDtr(notice);
    setupAddOtRecord(notice, reload);
    const disputeFilter = document.getElementById("disputeFilter");
    disputeFilter?.addEventListener("change", (event) => {
        const val = event.target.value || "ALL";
        renderDisputes(disputes, val);
    });
}
void initDtrAudit();
import { initTheme } from "../../shared/theme.js";
initTheme();
