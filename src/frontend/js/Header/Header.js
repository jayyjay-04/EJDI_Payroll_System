"use strict";
(() => {
    const FALLBACK_HEADER_HTML = `
    <header class="topbar">
      <div class="topbar-left">
        <button
          type="button"
          class="menu-toggle"
          id="menuToggle"
          aria-label="Toggle navigation"
          aria-expanded="false"
        >
          Menu
        </button>
        <div class="topbar-heading">
          <span class="eyebrow" id="headerEyebrow">EJDalanon Incorporated</span>
          <h1 class="page-title" id="headerTitle">Payroll Dashboard</h1>
        </div>
      </div>
      <div class="topbar-right">
        <div class="period-control" id="periodControl">
          <label for="periodSelect" class="sr-only">Select Pay Period</label>
          <select id="periodSelect" class="period-select">
            <option value="dec-1">Dec 1 – Dec 15, 2026</option>
            <option value="nov-2">Nov 16 – Nov 30, 2026</option>
            <option value="nov-1">Nov 1 – Nov 15, 2026</option>
          </select>
        </div>
        <span class="user-pill" id="headerUser">Admin</span>
      </div>
    </header>
  `;
    function initHeader(container) {
        let savedRole = "";
        try {
            savedRole = sessionStorage.getItem("ejdi_role") || "";
        }
        catch {
            savedRole = "";
        }
        const eyebrow = container.dataset.eyebrow || "EJDalanon Incorporated";
        const title = container.dataset.title || "Payroll Dashboard";
        const user = savedRole || container.dataset.user || "Payroll Officer";
        const showPeriod = container.dataset.showPeriod !== "false";
        const eyebrowEl = container.querySelector("#headerEyebrow");
        const titleEl = container.querySelector("#headerTitle");
        const userEl = container.querySelector("#headerUser");
        const periodControl = container.querySelector("#periodControl");
        const periodSelect = container.querySelector("#periodSelect");
        if (eyebrowEl)
            eyebrowEl.textContent = eyebrow;
        if (titleEl)
            titleEl.textContent = title;
        if (userEl)
            userEl.textContent = user;
        if (periodControl)
            periodControl.hidden = !showPeriod;
        if (periodSelect && showPeriod) {
            periodSelect.addEventListener("change", () => {
                document.dispatchEvent(new CustomEvent("periodchange", {
                    detail: { period: periodSelect.value },
                }));
            });
            document.dispatchEvent(new CustomEvent("headerready", {
                detail: { period: periodSelect.value },
            }));
        }
    }
    function mountHeader() {
        const container = document.getElementById("header-container");
        if (!container)
            return;
        const basePath = (container.dataset.basePath || "../..").replace(/\/+$/, "");
        const headerUrl = `${basePath}/Header/Header.html`;
        if (window.location.protocol === "file:") {
            container.innerHTML = FALLBACK_HEADER_HTML;
            initHeader(container);
            return;
        }
        fetch(headerUrl)
            .then((response) => {
            if (!response.ok) {
                throw new Error("Failed to load Header.html");
            }
            return response.text();
        })
            .then((html) => {
            container.innerHTML = html;
            initHeader(container);
        })
            .catch(() => {
            container.innerHTML = FALLBACK_HEADER_HTML;
            initHeader(container);
        });
    }
    mountHeader();
})();
