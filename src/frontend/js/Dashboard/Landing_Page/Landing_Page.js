"use strict";
(() => {
    const periodData = {
        "dec-1": {
            label: "Dec 1 – 15",
            employees: "124",
            employeesMeta: "+4 active this cutoff",
            grossPay: "₱1,845,200",
            grossMeta: "Regular & allowances",
            pending: "7",
            pendingMeta: "Awaiting verification",
            status: "Draft",
            statusMeta: "Release: Dec 15, 2026",
            departments: [
                { name: "Operations", amount: "₱682,000", share: 82 },
                { name: "Logistics", amount: "₱418,500", share: 56 },
                { name: "Admin & HR", amount: "₱312,400", share: 42 },
                { name: "Finance", amount: "₱248,300", share: 34 },
                { name: "IT & Systems", amount: "₱184,000", share: 26 },
            ],
        },
        "nov-2": {
            label: "Nov 16 – 30",
            employees: "120",
            employeesMeta: "All staff accounted",
            grossPay: "₱1,790,400",
            grossMeta: "Finalized payroll",
            pending: "0",
            pendingMeta: "All timesheets approved",
            status: "Released",
            statusMeta: "Released: Nov 30, 2026",
            departments: [
                { name: "Operations", amount: "₱660,200", share: 80 },
                { name: "Logistics", amount: "₱405,000", share: 54 },
                { name: "Admin & HR", amount: "₱305,100", share: 41 },
                { name: "Finance", amount: "₱241,100", share: 33 },
                { name: "IT & Systems", amount: "₱179,000", share: 25 },
            ],
        },
        "nov-1": {
            label: "Nov 1 – 15",
            employees: "119",
            employeesMeta: "All staff accounted",
            grossPay: "₱1,768,900",
            grossMeta: "Finalized payroll",
            pending: "0",
            pendingMeta: "All timesheets approved",
            status: "Released",
            statusMeta: "Released: Nov 15, 2026",
            departments: [
                { name: "Operations", amount: "₱651,000", share: 79 },
                { name: "Logistics", amount: "₱398,400", share: 53 },
                { name: "Admin & HR", amount: "₱302,000", share: 40 },
                { name: "Finance", amount: "₱239,500", share: 32 },
                { name: "IT & Systems", amount: "₱178,000", share: 24 },
            ],
        },
    };
    const deptList = document.getElementById("deptList");
    const deptPeriodLabel = document.getElementById("deptPeriodLabel");
    const statEmployees = document.getElementById("statEmployees");
    const statEmployeesMeta = document.getElementById("statEmployeesMeta");
    const statGrossPay = document.getElementById("statGrossPay");
    const statGrossMeta = document.getElementById("statGrossMeta");
    const statPending = document.getElementById("statPending");
    const statPendingMeta = document.getElementById("statPendingMeta");
    const statStatus = document.getElementById("statStatus");
    const statStatusMeta = document.getElementById("statStatusMeta");
    function renderPeriod(periodKey) {
        const data = periodData[periodKey];
        if (!data || !deptList)
            return;
        if (statEmployees)
            statEmployees.textContent = data.employees;
        if (statEmployeesMeta)
            statEmployeesMeta.textContent = data.employeesMeta;
        if (statGrossPay)
            statGrossPay.textContent = data.grossPay;
        if (statGrossMeta)
            statGrossMeta.textContent = data.grossMeta;
        if (statPending)
            statPending.textContent = data.pending;
        if (statPendingMeta)
            statPendingMeta.textContent = data.pendingMeta;
        if (statStatus)
            statStatus.textContent = data.status;
        if (statStatusMeta)
            statStatusMeta.textContent = data.statusMeta;
        if (deptPeriodLabel)
            deptPeriodLabel.textContent = data.label;
        deptList.innerHTML = "";
        data.departments.forEach((dept) => {
            const row = document.createElement("div");
            row.className = "dept-row";
            const top = document.createElement("div");
            top.className = "dept-row-top";
            const nameEl = document.createElement("span");
            nameEl.className = "dept-name";
            nameEl.textContent = dept.name;
            const amountEl = document.createElement("span");
            amountEl.className = "dept-amount";
            amountEl.textContent = dept.amount;
            top.appendChild(nameEl);
            top.appendChild(amountEl);
            const track = document.createElement("div");
            track.className = "bar-track";
            const fill = document.createElement("div");
            fill.className = "bar-fill";
            fill.style.width = `${dept.share}%`;
            track.appendChild(fill);
            row.appendChild(top);
            row.appendChild(track);
            deptList.appendChild(row);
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
