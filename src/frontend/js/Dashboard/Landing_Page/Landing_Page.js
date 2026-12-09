"use strict";
(() => {
    const periodData = {
        "dec-1": {
            label: "Dec 1 – 15",
            cycleStage: 3,
            cycleBadge: "Stage 3: DTR Audit",
            cycleSummary: "Stage 3 of 5: Evaluating shifts, disputes, paid leaves, and OT before computation.",
            employees: "124",
            employeesMeta: "Schedules & rates loaded",
            auditFlags: "7",
            auditMeta: "Late, UT, Overbreak, Missing",
            earnings: "₱1,845,200",
            earningsMeta: "Basic + Holiday + OT + Allow.",
            netPay: "₱1,612,450",
            netMeta: "After statutory & DTR deductions",
            breakdown: [
                { name: "Gross Basic (Days Present × Daily)", amount: "₱1,482,000", share: 82 },
                { name: "Holiday & Approved OT Pay", amount: "₱198,200", share: 28 },
                { name: "Active Allowances", amount: "₱165,000", share: 24 },
                {
                    name: "Statutory (SSS, PhilHealth, Pag-IBIG, Tax)",
                    amount: "−₱214,350",
                    share: 30,
                    isDeduction: true,
                },
                {
                    name: "Late / UT / Overbreak Deductions",
                    amount: "−₱18,400",
                    share: 8,
                    isDeduction: true,
                },
            ],
        },
        "nov-2": {
            label: "Nov 16 – 30",
            cycleStage: 5,
            cycleBadge: "Stage 5: Locked",
            cycleSummary: "Stage 5 of 5: Payroll verified, locked to history, and payslips/remittances exported.",
            employees: "120",
            employeesMeta: "All active records locked",
            auditFlags: "0",
            auditMeta: "DTR finalized for cut-off",
            earnings: "₱1,790,400",
            earningsMeta: "Basic + Holiday + OT + Allow.",
            netPay: "₱1,588,900",
            netMeta: "Released Nov 30, 2026",
            breakdown: [
                { name: "Gross Basic (Days Present × Daily)", amount: "₱1,452,000", share: 80 },
                { name: "Holiday & Approved OT Pay", amount: "₱176,400", share: 25 },
                { name: "Active Allowances", amount: "₱162,000", share: 23 },
                {
                    name: "Statutory (SSS, PhilHealth, Pag-IBIG, Tax)",
                    amount: "−₱189,100",
                    share: 27,
                    isDeduction: true,
                },
                {
                    name: "Late / UT / Overbreak Deductions",
                    amount: "−₱12,400",
                    share: 6,
                    isDeduction: true,
                },
            ],
        },
        "nov-1": {
            label: "Nov 1 – 15",
            cycleStage: 5,
            cycleBadge: "Stage 5: Locked",
            cycleSummary: "Stage 5 of 5: Payroll verified, locked to history, and payslips/remittances exported.",
            employees: "119",
            employeesMeta: "All active records locked",
            auditFlags: "0",
            auditMeta: "DTR finalized for cut-off",
            earnings: "₱1,768,900",
            earningsMeta: "Basic + Holiday + OT + Allow.",
            netPay: "₱1,571,320",
            netMeta: "Released Nov 15, 2026",
            breakdown: [
                { name: "Gross Basic (Days Present × Daily)", amount: "₱1,436,500", share: 79 },
                { name: "Holiday & Approved OT Pay", amount: "₱172,400", share: 24 },
                { name: "Active Allowances", amount: "₱160,000", share: 22 },
                {
                    name: "Statutory (SSS, PhilHealth, Pag-IBIG, Tax)",
                    amount: "−₱186,480",
                    share: 26,
                    isDeduction: true,
                },
                {
                    name: "Late / UT / Overbreak Deductions",
                    amount: "−₱11,100",
                    share: 5,
                    isDeduction: true,
                },
            ],
        },
    };
    const breakdownList = document.getElementById("breakdownList");
    const enginePeriodLabel = document.getElementById("enginePeriodLabel");
    const cycleBadge = document.getElementById("cycleBadge");
    const cycleSummaryText = document.getElementById("cycleSummaryText");
    const cycleStepEls = document.querySelectorAll("#cycleSteps .cycle-step");
    const statEmployees = document.getElementById("statEmployees");
    const statEmployeesMeta = document.getElementById("statEmployeesMeta");
    const statAuditFlags = document.getElementById("statAuditFlags");
    const statAuditMeta = document.getElementById("statAuditMeta");
    const statEarnings = document.getElementById("statEarnings");
    const statEarningsMeta = document.getElementById("statEarningsMeta");
    const statNetPay = document.getElementById("statNetPay");
    const statNetMeta = document.getElementById("statNetMeta");
    function renderPeriod(periodKey) {
        const data = periodData[periodKey];
        if (!data || !breakdownList)
            return;
        if (statEmployees)
            statEmployees.textContent = data.employees;
        if (statEmployeesMeta)
            statEmployeesMeta.textContent = data.employeesMeta;
        if (statAuditFlags)
            statAuditFlags.textContent = data.auditFlags;
        if (statAuditMeta)
            statAuditMeta.textContent = data.auditMeta;
        if (statEarnings)
            statEarnings.textContent = data.earnings;
        if (statEarningsMeta)
            statEarningsMeta.textContent = data.earningsMeta;
        if (statNetPay)
            statNetPay.textContent = data.netPay;
        if (statNetMeta)
            statNetMeta.textContent = data.netMeta;
        if (enginePeriodLabel)
            enginePeriodLabel.textContent = data.label;
        if (cycleBadge)
            cycleBadge.textContent = data.cycleBadge;
        if (cycleSummaryText)
            cycleSummaryText.textContent = data.cycleSummary;
        cycleStepEls.forEach((stepEl) => {
            const stepNum = Number(stepEl.dataset.step || "0");
            stepEl.classList.remove("done", "current");
            if (stepNum < data.cycleStage) {
                stepEl.classList.add("done");
            }
            else if (stepNum === data.cycleStage) {
                stepEl.classList.add("current");
            }
        });
        breakdownList.innerHTML = "";
        data.breakdown.forEach((item) => {
            const row = document.createElement("div");
            row.className = "breakdown-row";
            const top = document.createElement("div");
            top.className = "breakdown-top";
            const nameEl = document.createElement("span");
            nameEl.className = "breakdown-name";
            nameEl.textContent = item.name;
            const amountEl = document.createElement("span");
            amountEl.className = "breakdown-amount";
            amountEl.textContent = item.amount;
            top.appendChild(nameEl);
            top.appendChild(amountEl);
            const track = document.createElement("div");
            track.className = "bar-track";
            const fill = document.createElement("div");
            fill.className = item.isDeduction ? "bar-fill deduction" : "bar-fill";
            fill.style.width = `${item.share}%`;
            track.appendChild(fill);
            row.appendChild(top);
            row.appendChild(track);
            breakdownList.appendChild(row);
        });
    }
    renderPeriod("dec-1");
    document.addEventListener("headerready", (event) => {
        const customEvent = event;
        if (customEvent.detail?.period) {
            renderPeriod(customEvent.detail.period);
        }
    });
    document.addEventListener("periodchange", (event) => {
        const customEvent = event;
        if (customEvent.detail?.period) {
            renderPeriod(customEvent.detail.period);
        }
    });
})();
