(() => {
  interface EmployeeRow {
    "Employee ID": number;
    Name: string;
    Role: number;
    Base_Schedule: string;
    Status: "Active" | "Inactive";
  }

  interface PayComponentRow {
    Component_Name: string;
    Type: "ADD" | "DEDUCT";
    Default_Frequency: string;
    Description: string | null;
  }

  interface CompensationRow {
    "Employee ID": number;
    Type: "ADD" | "DEDUCT";
    Description: string;
    Amount: number;
    Frequency: string;
    Effective_Date: string;
  }

  interface ScheduleRow {
    "Schedule ID": string;
    Monday: string | null;
    Saturday: string | null;
    Sunday: string | null;
    "Grace Period": number | null;
  }

  const sampleEmployees: EmployeeRow[] = [
    { "Employee ID": 21020019, Name: "Angelica.Talucod", Role: 14, Base_Schedule: "Default", Status: "Active" },
    { "Employee ID": 25060121, Name: "Mark.Villanueva", Role: 0, Base_Schedule: "A", Status: "Active" },
    { "Employee ID": 23040088, Name: "Clarisse.Mendoza", Role: 4, Base_Schedule: "Default", Status: "Active" },
    { "Employee ID": 20010005, Name: "Rafael.Domingo", Role: 2, Base_Schedule: "Default", Status: "Inactive" },
  ];

  const sampleComponents: PayComponentRow[] = [
    { Component_Name: "Basic Salary", Type: "ADD", Default_Frequency: "Daily", Description: "Daily base rate" },
    { Component_Name: "Food Allowance", Type: "ADD", Default_Frequency: "Per Pay Period", Description: "Meal subsidy" },
    { Component_Name: "Loan", Type: "DEDUCT", Default_Frequency: "Second Cutoff", Description: "Company salary loan" },
  ];

  const sampleCompensation: CompensationRow[] = [
    { "Employee ID": 21020019, Type: "ADD", Description: "Basic Salary", Amount: 750, Frequency: "Daily", Effective_Date: "2026-01-01" },
    { "Employee ID": 21020019, Type: "ADD", Description: "Food Allowance", Amount: 1500, Frequency: "Per Pay Period", Effective_Date: "2026-01-01" },
    { "Employee ID": 25060121, Type: "ADD", Description: "Basic Salary", Amount: 680, Frequency: "Daily", Effective_Date: "2026-06-01" },
    { "Employee ID": 25060121, Type: "DEDUCT", Description: "SSS", Amount: 560, Frequency: "Second Cutoff", Effective_Date: "2026-06-01" },
  ];

  const sampleSchedules: ScheduleRow[] = [
    { "Schedule ID": "Default", Monday: "8:00 AM - 5:00 PM", Saturday: "8:00 AM - 5:00 PM", Sunday: null, "Grace Period": 15 },
    { "Schedule ID": "A", Monday: "9:00 AM - 6:00 PM", Saturday: null, Sunday: null, "Grace Period": 0 },
  ];

  const formatUiName = (rawName: string): string => rawName.replace(/\./g, " ");

  function renderEmployees(): void {
    const tbody = document.getElementById("employeesTableBody");
    const searchInput = document.getElementById("empSearch") as HTMLInputElement | null;
    const statusFilter = document.getElementById("empStatusFilter") as HTMLSelectElement | null;
    if (!tbody) return;

    const query = (searchInput?.value || "").trim().toLowerCase();
    const status = statusFilter?.value || "ALL";

    const filtered = sampleEmployees.filter((emp) => {
      const matchesStatus = status === "ALL" || emp.Status === status;
      const formatted = formatUiName(emp.Name).toLowerCase();
      const matchesQuery =
        !query ||
        String(emp["Employee ID"]).includes(query) ||
        formatted.includes(query) ||
        emp.Name.toLowerCase().includes(query);
      return matchesStatus && matchesQuery;
    });

    tbody.innerHTML = filtered
      .map(
        (emp) => `
        <tr>
          <td class="mono">${emp["Employee ID"]}</td>
          <td><strong>${formatUiName(emp.Name)}</strong></td>
          <td class="mono">${emp.Name}</td>
          <td>${emp.Role}</td>
          <td><span class="pill pill-outline">${emp.Base_Schedule}</span></td>
          <td><span class="pill ${emp.Status === "Active" ? "pill-dark" : "pill-muted"}">${emp.Status}</span></td>
        </tr>`
      )
      .join("");
  }

  function renderCompensation(): void {
    const compBody = document.getElementById("componentsTableBody");
    const assignBody = document.getElementById("compensationTableBody");

    if (compBody) {
      compBody.innerHTML = sampleComponents
        .map(
          (c) => `
          <tr>
            <td><strong>${c.Component_Name}</strong></td>
            <td><span class="pill ${c.Type === "ADD" ? "pill-dark" : "pill-outline"}">${c.Type}</span></td>
            <td>${c.Default_Frequency}</td>
            <td>${c.Description || "—"}</td>
          </tr>`
        )
        .join("");
    }

    if (assignBody) {
      assignBody.innerHTML = sampleCompensation
        .map(
          (item) => `
          <tr>
            <td class="mono">${item["Employee ID"]}</td>
            <td><span class="pill ${item.Type === "ADD" ? "pill-dark" : "pill-outline"}">${item.Type}</span></td>
            <td>${item.Description}</td>
            <td class="num">₱${item.Amount.toLocaleString("en-PH", { minimumFractionDigits: 2 })}</td>
            <td>${item.Frequency}</td>
            <td class="mono">${item.Effective_Date}</td>
          </tr>`
        )
        .join("");
    }
  }

  function renderSchedules(): void {
    const schedBody = document.getElementById("schedulesTableBody");
    const overBody = document.getElementById("overridesTableBody");

    if (schedBody) {
      schedBody.innerHTML = sampleSchedules
        .map(
          (s) => `
          <tr>
            <td><strong>${s["Schedule ID"]}</strong></td>
            <td>${s.Monday || "Rest Day"}</td>
            <td>${s.Saturday || "Rest Day"}</td>
            <td>${s.Sunday || "Rest Day"}</td>
            <td class="num">${s["Grace Period"] ?? 0}</td>
          </tr>`
        )
        .join("");
    }

    if (overBody) {
      overBody.innerHTML = `
        <tr>
          <td><span class="schema-tag">Schedule_History</span></td>
          <td class="mono">25060121</td>
          <td>Schedule ID: <strong>A</strong></td>
          <td class="mono">2026-12-01</td>
          <td class="mono">2026-12-31</td>
        </tr>
        <tr>
          <td><span class="schema-tag">Custom_Breaks</span></td>
          <td class="mono">21020019</td>
          <td>Break 1: <strong>60m</strong> · Break 2: <strong>35m</strong></td>
          <td class="mono">2026-01-01</td>
          <td class="mono">2026-12-31</td>
        </tr>
      `;
    }
  }

  function renderSettingsAndAccess(): void {
    const settingsBody = document.getElementById("settingsTableBody");
    const accessBody = document.getElementById("accessTableBody");

    if (settingsBody) {
      settingsBody.innerHTML = `
        <tr><td><span class="schema-tag">Settings</span></td><td class="mono">SSS_Rate</td><td class="num"><strong>12.0</strong></td><td>%</td></tr>
        <tr><td><span class="schema-tag">Settings</span></td><td class="mono">PhilHealth_Rate</td><td class="num"><strong>5.0</strong></td><td>%</td></tr>
        <tr><td><span class="schema-tag">Settings</span></td><td class="mono">PagIBIG_Rate</td><td class="num"><strong>2.0</strong></td><td>%</td></tr>
        <tr><td><span class="schema-tag">Settings</span></td><td class="mono">OT_Multiplier</td><td class="num"><strong>1.25</strong></td><td>×</td></tr>
        <tr><td><span class="schema-tag">Holidays</span></td><td class="mono">2026-12-25</td><td>Christmas Day</td><td><span class="pill pill-dark">Regular (+100%)</span></td></tr>
      `;
    }

    if (accessBody) {
      accessBody.innerHTML = `
        <tr><td>lsantos.ejdalanon@gmail.com</td><td><span class="pill pill-dark">Admin</span></td><td class="mono">2026-01-10 09:15:00</td></tr>
        <tr><td>hr.manager@ejdalanon.com</td><td><span class="pill pill-outline">Manager</span></td><td class="mono">2026-02-01 10:00:00</td></tr>
        <tr><td>dev.payroll@ejdalanon.com</td><td><span class="pill pill-muted">Dev</span></td><td class="mono">2026-01-05 08:30:00</td></tr>
      `;
    }
  }

  function setupTabs(): void {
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
        panels.forEach((panel) => {
          panel.hidden = panel.dataset.tabPanel !== target;
        });
      });
    });
  }

  function setupDemoActions(): void {
    const notice = document.getElementById("masterNotice");
    document.querySelectorAll<HTMLButtonElement>("[data-demo-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (notice) {
          notice.textContent = `Placeholder action "${btn.dataset.demoAction}" triggered — awaiting Google Sheets API integration.`;
        }
      });
    });
  }

  renderEmployees();
  renderCompensation();
  renderSchedules();
  renderSettingsAndAccess();
  setupTabs();
  setupDemoActions();

  document.getElementById("empSearch")?.addEventListener("input", renderEmployees);
  document.getElementById("empStatusFilter")?.addEventListener("change", renderEmployees);
})();
