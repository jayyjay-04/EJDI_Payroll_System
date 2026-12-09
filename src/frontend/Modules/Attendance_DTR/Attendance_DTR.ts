(() => {
  interface PivotedDtrRow {
    employeeId: number;
    name: string;
    date: string;
    slots: [string | null, string | null, string | null, string | null, string | null, string | null];
    state: "Complete" | "Incomplete";
  }

  interface RawTimeEntryRow {
    ID: string;
    "Employee ID": number;
    name: string;
    "Time Entry": string;
  }

  const samplePivoted: PivotedDtrRow[] = [
    {
      employeeId: 21020019,
      name: "Angelica Talucod",
      date: "2026-12-09",
      slots: ["07:54:12", "12:01:05", "12:58:40", "15:02:11", "15:18:09", "17:04:33"],
      state: "Complete",
    },
    {
      employeeId: 25060121,
      name: "Mark Villanueva",
      date: "2026-12-09",
      slots: ["08:59:10", "12:00:00", "13:00:00", null, null, null],
      state: "Incomplete",
    },
    {
      employeeId: 23040088,
      name: "Clarisse Mendoza",
      date: "2026-12-09",
      slots: ["08:12:45", "12:05:10", "13:15:22", null, null, "17:02:01"],
      state: "Complete",
    },
  ];

  const sampleRaw: RawTimeEntryRow[] = [
    { ID: "2102001912092026", "Employee ID": 21020019, name: "Angelica Talucod", "Time Entry": "2026-12-09 07:54:12" },
    { ID: "2102001912092026", "Employee ID": 21020019, name: "Angelica Talucod", "Time Entry": "2026-12-09 12:01:05" },
    { ID: "2102001912092026", "Employee ID": 21020019, name: "Angelica Talucod", "Time Entry": "2026-12-09 12:58:40" },
    { ID: "2506012112092026", "Employee ID": 25060121, name: "Mark Villanueva", "Time Entry": "2026-12-09 08:59:10" },
  ];

  function renderPivoted(): void {
    const tbody = document.getElementById("pivotedDtrBody");
    const searchInput = document.getElementById("dtrSearch") as HTMLInputElement | null;
    if (!tbody) return;

    const query = (searchInput?.value || "").trim().toLowerCase();
    const rows = samplePivoted.filter(
      (r) => !query || String(r.employeeId).includes(query) || r.name.toLowerCase().includes(query)
    );

    tbody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <td class="mono">${r.employeeId}</td>
          <td><strong>${r.name}</strong></td>
          <td class="mono">${r.date}</td>
          ${r.slots.map((s) => `<td class="mono">${s || "—"}</td>`).join("")}
          <td><span class="pill ${r.state === "Complete" ? "pill-dark" : "pill-outline"}">${r.state}</span></td>
        </tr>`
      )
      .join("");
  }

  function renderRaw(): void {
    const tbody = document.getElementById("rawEntriesBody");
    if (!tbody) return;

    tbody.innerHTML = sampleRaw
      .map(
        (r) => `
        <tr>
          <td class="mono">${r.ID}</td>
          <td class="mono">${r["Employee ID"]}</td>
          <td>${r.name}</td>
          <td class="mono">${r["Time Entry"]}</td>
        </tr>`
      )
      .join("");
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

  const notice = document.getElementById("attendanceNotice");
  document.querySelectorAll<HTMLButtonElement>("[data-demo-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (notice) {
        notice.textContent = `Placeholder action "${btn.dataset.demoAction}" triggered — awaiting Time_Entries backend.`;
      }
    });
  });

  renderPivoted();
  renderRaw();
  setupTabs();
  document.getElementById("dtrSearch")?.addEventListener("input", renderPivoted);
})();
