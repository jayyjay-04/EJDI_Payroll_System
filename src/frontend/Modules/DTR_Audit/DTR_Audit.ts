(() => {
  interface DisputeRow {
    Date: string;
    "Employee ID": number;
    t1: string | null;
    t2: string | null;
    t3: string | null;
    t4: string | null;
    t5: string | null;
    t6: string | null;
    Remarks: "Correction" | "LEAVE";
  }

  const sampleDisputes: DisputeRow[] = [
    {
      Date: "2026-12-08",
      "Employee ID": 25060121,
      t1: "07:50:00",
      t2: "12:00:00",
      t3: "13:00:00",
      t4: null,
      t5: null,
      t6: "17:05:00",
      Remarks: "Correction",
    },
    {
      Date: "2026-12-07",
      "Employee ID": 21020019,
      t1: null,
      t2: null,
      t3: null,
      t4: null,
      t5: null,
      t6: null,
      Remarks: "LEAVE",
    },
    {
      Date: "2026-12-06",
      "Employee ID": 23040088,
      t1: "07:58:00 AM",
      t2: "12:00:00 PM",
      t3: "01:00:00 PM",
      t4: null,
      t5: null,
      t6: "05:00:00 PM",
      Remarks: "Correction",
    },
  ];

  function renderFlags(): void {
    const tbody = document.getElementById("auditFlagsBody");
    if (!tbody) return;
    tbody.innerHTML = `
      <tr>
        <td class="mono">25060121</td>
        <td><strong>Mark Villanueva</strong></td>
        <td class="mono">2026-12-09</td>
        <td>A (9:00 AM - 6:00 PM)</td>
        <td><span class="pill pill-outline">Missing Punch</span></td>
        <td class="num">—</td>
        <td><span class="pill pill-muted">Needs Correction</span></td>
      </tr>
      <tr>
        <td class="mono">23040088</td>
        <td><strong>Clarisse Mendoza</strong></td>
        <td class="mono">2026-12-09</td>
        <td>Default (8:00 AM - 5:00 PM)</td>
        <td><span class="pill pill-outline">Overbreak</span></td>
        <td class="num">10</td>
        <td><span class="pill pill-dark">Auto-Deduct</span></td>
      </tr>
      <tr>
        <td class="mono">21020019</td>
        <td><strong>Angelica Talucod</strong></td>
        <td class="mono">2026-12-07</td>
        <td>Default (8:00 AM - 5:00 PM)</td>
        <td><span class="pill pill-dark">Paid LEAVE</span></td>
        <td class="num">0</td>
        <td><span class="pill pill-dark">Exempt</span></td>
      </tr>
    `;
  }

  function renderDisputes(): void {
    const tbody = document.getElementById("disputesBody");
    const filter = document.getElementById("disputeFilter") as HTMLSelectElement | null;
    if (!tbody) return;

    const val = filter?.value || "ALL";
    const rows = sampleDisputes.filter((d) => val === "ALL" || d.Remarks === val);

    tbody.innerHTML = rows
      .map(
        (d) => `
        <tr>
          <td class="mono">${d.Date}</td>
          <td class="mono">${d["Employee ID"]}</td>
          <td class="mono">${d.t1 || "—"}</td>
          <td class="mono">${d.t2 || "—"}</td>
          <td class="mono">${d.t3 || "—"}</td>
          <td class="mono">${d.t4 || "—"}</td>
          <td class="mono">${d.t5 || "—"}</td>
          <td class="mono">${d.t6 || "—"}</td>
          <td><span class="pill ${d.Remarks === "LEAVE" ? "pill-dark" : "pill-outline"}">${d.Remarks}</span></td>
        </tr>`
      )
      .join("");
  }

  function renderOvertime(): void {
    const tbody = document.getElementById("overtimeBody");
    if (!tbody) return;
    tbody.innerHTML = `
      <tr>
        <td class="mono">21020019</td>
        <td><strong>Angelica Talucod</strong></td>
        <td class="mono">2026-12-05</td>
        <td class="num"><strong>2.37</strong></td>
        <td class="mono">1.25×</td>
      </tr>
      <tr>
        <td class="mono">25060121</td>
        <td><strong>Mark Villanueva</strong></td>
        <td class="mono">2026-12-06</td>
        <td class="num"><strong>3.00</strong></td>
        <td class="mono">1.25×</td>
      </tr>
    `;
  }

  function setupTabs(): void {
    const tabButtons = document.querySelectorAll<HTMLButtonElement>(".tab-btn[data-tab]");
    const panels = document.querySelectorAll<HTMLElement>("[data-tab-panel]");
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

  const notice = document.getElementById("auditNotice");
  document.querySelectorAll<HTMLButtonElement>("[data-demo-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (notice) {
        notice.textContent = `Placeholder action "${btn.dataset.demoAction}" triggered — awaiting DTR Audit backend.`;
      }
    });
  });

  renderFlags();
  renderDisputes();
  renderOvertime();
  setupTabs();
  document.getElementById("disputeFilter")?.addEventListener("change", renderDisputes);
})();
