"use strict";
(() => {
    const payslips = {
        "21020019": {
            name: "Angelica Talucod",
            role: "Role 14 · Schedule: Default",
            basic: "₱8,250.00",
            holidayOt: "₱1,481.25",
            allowances: "₱1,500.00",
            statutory: "−₱910.00",
            dtrDed: "₱0.00",
            net: "₱10,321.25",
        },
        "25060121": {
            name: "Mark Villanueva",
            role: "Role 0 · Schedule: A",
            basic: "₱6,800.00",
            holidayOt: "₱1,275.00",
            allowances: "₱1,000.00",
            statutory: "−₱885.00",
            dtrDed: "−₱140.00",
            net: "₱8,050.00",
        },
        "23040088": {
            name: "Clarisse Mendoza",
            role: "Role 4 · Schedule: Default",
            basic: "₱7,700.00",
            holidayOt: "₱0.00",
            allowances: "₱1,200.00",
            statutory: "−₱900.00",
            dtrDed: "−₱85.00",
            net: "₱7,915.00",
        },
    };
    function renderGeneratedPayroll() {
        const tbody = document.getElementById("generatedPayrollBody");
        if (!tbody)
            return;
        tbody.innerHTML = `
      <tr>
        <td class="mono">2026-11-30 18:10:22</td>
        <td class="mono">1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms</td>
        <td>lsantos.ejdalanon@gmail.com</td>
      </tr>
      <tr>
        <td class="mono">2026-11-15 17:45:09</td>
        <td class="mono">1AbCdEfG9876543210ZyXwVuTsRqPoNmLkJiHgFeDcBa</td>
        <td>hr.manager@ejdalanon.com</td>
      </tr>
      <tr>
        <td class="mono">2026-10-31 18:02:41</td>
        <td class="mono">1QwErTyUiOpAsDfGhJkLzXcVbNm1234567890AbCdEf</td>
        <td>lsantos.ejdalanon@gmail.com</td>
      </tr>
    `;
    }
    function renderPayslip() {
        const select = document.getElementById("payslipEmpSelect");
        const card = document.getElementById("payslipPreviewCard");
        if (!select || !card)
            return;
        const id = select.value;
        const p = payslips[id] || payslips["21020019"];
        card.innerHTML = `
      <div class="payslip-header">
        <div>
          <strong>EJDalanon Incorporated</strong>
          <div class="tab-meta">${p.name} (ID: ${id})</div>
          <div class="tab-meta">${p.role}</div>
        </div>
        <span class="pill pill-dark">NET: ${p.net}</span>
      </div>
      <div class="payslip-rows">
        <div>
          <div class="payslip-line"><span>Basic Pay</span><strong>${p.basic}</strong></div>
          <div class="payslip-line"><span>Holiday &amp; OT</span><strong>${p.holidayOt}</strong></div>
          <div class="payslip-line"><span>Allowances</span><strong>${p.allowances}</strong></div>
        </div>
        <div>
          <div class="payslip-line"><span>Statutory (SSS/PH/PI)</span><strong>${p.statutory}</strong></div>
          <div class="payslip-line"><span>DTR Deductions</span><strong>${p.dtrDed}</strong></div>
          <div class="payslip-line"><span><strong>Net Take-Home</strong></span><strong>${p.net}</strong></div>
        </div>
      </div>
    `;
    }
    function renderUpdates() {
        const tbody = document.getElementById("updatesBody");
        if (!tbody)
            return;
        const rows = [
            { table: "Employees", by: "HR_App", ts: "2026-12-09 08:15:00" },
            { table: "Time_Entries", by: "Biometrics_Sync", ts: "2026-12-09 09:00:12" },
            { table: "TimeEntry_Dispute", by: "App_Upload", ts: "2026-12-09 09:20:44" },
            { table: "Overtime", by: "HR_App_Batch", ts: "2026-12-08 18:12:00" },
            { table: "Compensation", by: "HR_App", ts: "2026-12-01 10:05:33" },
            { table: "Schedules", by: "HR_App", ts: "2026-11-28 14:22:10" },
            { table: "Generated_Payroll", by: "lsantos.ejdalanon@gmail.com", ts: "2026-11-30 18:10:22" },
        ];
        tbody.innerHTML = rows
            .map((r) => `
        <tr>
          <td class="mono"><strong>${r.table}</strong></td>
          <td>${r.by}</td>
          <td class="mono">${r.ts}</td>
          <td><span class="pill pill-dark">Cached</span></td>
        </tr>`)
            .join("");
    }
    function renderLogs() {
        const tbody = document.getElementById("logsBody");
        if (!tbody)
            return;
        tbody.innerHTML = `
      <tr>
        <td class="mono">2026-12-09 09:21:00</td>
        <td>lsantos.ejdalanon@gmail.com</td>
        <td><span class="pill pill-outline">SCHEMA_INIT</span></td>
        <td class="mono">{"status":"placeholder","tables":15}</td>
      </tr>
    `;
    }
    function setupTabs() {
        const tabButtons = document.querySelectorAll(".tab-btn[data-tab]");
        const panels = document.querySelectorAll("[data-tab-panel]");
        tabButtons.forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.dataset.tab;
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
    const notice = document.getElementById("reportsNotice");
    document.querySelectorAll("[data-demo-action]").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (notice) {
                notice.textContent = `Placeholder action "${btn.dataset.demoAction}" triggered — awaiting PDF/CSV export backend.`;
            }
        });
    });
    renderGeneratedPayroll();
    renderPayslip();
    renderUpdates();
    renderLogs();
    setupTabs();
    document.getElementById("payslipEmpSelect")?.addEventListener("change", renderPayslip);
})();
