(() => {
  interface DraftRow {
    employeeId: number;
    name: string;
    days: number;
    basic: number;
    holidayOt: number;
    allowances: number;
    sss: number;
    philhealth: number;
    pagibig: number;
    dtrDeduction: number;
  }

  const sampleDraft: DraftRow[] = [
    {
      employeeId: 21020019,
      name: "Angelica Talucod",
      days: 11,
      basic: 8250,
      holidayOt: 1481.25,
      allowances: 1500,
      sss: 560,
      philhealth: 250,
      pagibig: 100,
      dtrDeduction: 0,
    },
    {
      employeeId: 25060121,
      name: "Mark Villanueva",
      days: 10,
      basic: 6800,
      holidayOt: 1275,
      allowances: 1000,
      sss: 560,
      philhealth: 225,
      pagibig: 100,
      dtrDeduction: 140,
    },
    {
      employeeId: 23040088,
      name: "Clarisse Mendoza",
      days: 11,
      basic: 7700,
      holidayOt: 0,
      allowances: 1200,
      sss: 560,
      philhealth: 240,
      pagibig: 100,
      dtrDeduction: 85,
    },
  ];

  const php = (n: number): string =>
    `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  function renderRegister(): void {
    const tbody = document.getElementById("payrollRegisterBody");
    const useSss = (document.getElementById("toggleSSS") as HTMLInputElement | null)?.checked ?? true;
    const usePh = (document.getElementById("togglePhilHealth") as HTMLInputElement | null)?.checked ?? true;
    const usePi = (document.getElementById("togglePagIBIG") as HTMLInputElement | null)?.checked ?? true;
    if (!tbody) return;

    tbody.innerHTML = sampleDraft
      .map((row) => {
        const statutory =
          (useSss ? row.sss : 0) +
          (usePh ? row.philhealth : 0) +
          (usePi ? row.pagibig : 0);
        const net = row.basic + row.holidayOt + row.allowances - statutory - row.dtrDeduction;
        return `
          <tr>
            <td class="mono">${row.employeeId}</td>
            <td><strong>${row.name}</strong></td>
            <td class="num">${row.days}</td>
            <td class="num">${php(row.basic)}</td>
            <td class="num">${php(row.holidayOt)}</td>
            <td class="num">${php(row.allowances)}</td>
            <td class="num">−${php(statutory)}</td>
            <td class="num">−${php(row.dtrDeduction)}</td>
            <td class="num"><strong>${php(net)}</strong></td>
          </tr>`;
      })
      .join("");
  }

  ["toggleSSS", "togglePhilHealth", "togglePagIBIG"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", renderRegister);
  });

  const notice = document.getElementById("payrollGenNotice");
  document.querySelectorAll<HTMLButtonElement>("[data-demo-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (notice) {
        notice.textContent = `Placeholder action "${btn.dataset.demoAction}" triggered — awaiting Computation Engine & Generated_Payroll backend.`;
      }
    });
  });

  renderRegister();
})();
