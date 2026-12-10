import { PayrollStore } from "../../shared/store.js";
const php = (n) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function initLandingPage() {
    const statEmployees = document.getElementById("statEmployees");
    const statEmployeesMeta = document.getElementById("statEmployeesMeta");
    const statAuditFlags = document.getElementById("statAuditFlags");
    const statEarnings = document.getElementById("statEarnings");
    const statNetPay = document.getElementById("statNetPay");
    const navNotice = document.getElementById("navNotice");
    const setNotice = (message) => {
        if (navNotice)
            navNotice.textContent = message;
    };
    setNotice("Loading dashboard data from Google Sheets...");
    let employees = [];
    let timeEntries = [];
    let generated = [];
    let updates = [];
    let logs = [];
    try {
        const [empData, teData, gpData, updData, logData] = await Promise.all([
            PayrollStore.getTable("Employees", {
                onRevalidated: (fresh) => {
                    employees = fresh;
                },
            }),
            PayrollStore.getTable("Time_Entries", {
                onRevalidated: (fresh) => {
                    timeEntries = fresh;
                },
            }),
            PayrollStore.getTable("Generated_Payroll", {
                onRevalidated: (fresh) => {
                    generated = fresh;
                },
            }),
            PayrollStore.getTable("Updates", {
                onRevalidated: (fresh) => {
                    updates = fresh;
                },
            }),
            PayrollStore.getTable("Logs", {
                onRevalidated: (fresh) => {
                    logs = fresh;
                },
            }),
        ]);
        employees = empData;
        timeEntries = teData;
        generated = gpData;
        updates = updData;
        logs = logData;
    }
    catch (err) {
        setNotice(err instanceof Error ? err.message : "Failed to load dashboard data.");
        return;
    }
    const activeCount = employees.filter((e) => String(e.Status ?? "").trim() === "Active").length;
    if (statEmployees)
        statEmployees.textContent = String(activeCount);
    if (statEmployeesMeta)
        statEmployeesMeta.textContent = `${employees.length} total roster`;
    const auditFlags = timeEntries.filter((t) => !t["Time Entry"]).length;
    if (statAuditFlags)
        statAuditFlags.textContent = String(auditFlags);
    if (statEarnings)
        statEarnings.textContent = php(0);
    if (statNetPay)
        statNetPay.textContent = php(0);
    setNotice(`Loaded ${activeCount} active employees, ${generated.length} payroll runs, ${logs.length} logs.`);
}
void initLandingPage();
