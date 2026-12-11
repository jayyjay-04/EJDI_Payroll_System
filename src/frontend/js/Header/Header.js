"use strict";
(() => {
    const ROLE_STORAGE_KEY = "ejdi_preview_role";
    const PERIOD_STORAGE_KEY = "ejdi_period";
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
            <option value="2026-12-01">Dec 1 – 15, 2026</option>
          </select>
        </div>
        <div class="role-switcher" id="roleSwitcher" role="group" aria-label="Role Preview">
          <button
            type="button"
            class="role-btn is-active"
            data-role="FINANCE"
            aria-pressed="true"
          >
            FINANCE
          </button>
          <button
            type="button"
            class="role-btn"
            data-role="HR"
            aria-pressed="false"
          >
            HR
          </button>
        </div>
      </div>
    </header>
  `;
    /**
     * Normalizes any stored session role into the two supported supervisor roles.
     */
    function resolveActiveRole(fallbackAttr) {
        let raw = "";
        try {
            raw = sessionStorage.getItem(ROLE_STORAGE_KEY) || "";
        }
        catch {
            raw = "";
        }
        const candidate = (raw || fallbackAttr || "FINANCE").trim().toUpperCase();
        return candidate === "HR" ? "HR" : "FINANCE";
    }
    /**
     * Reads the persisted pay cutoff value from sessionStorage.
     */
    function resolveSavedPeriod() {
        try {
            return sessionStorage.getItem(PERIOD_STORAGE_KEY) || "";
        }
        catch {
            return "";
        }
    }
    /**
     * Updates the active state of the FINANCE and HR role buttons in the header.
     */
    function syncRoleButtons(container, activeRole) {
        const buttons = container.querySelectorAll(".role-btn");
        buttons.forEach((btn) => {
            const isMatch = btn.dataset.role === activeRole;
            btn.classList.toggle("is-active", isMatch);
            btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
        });
    }
    /**
     * Computes today's semi-monthly cutoff key (YYYY-MM-01 or YYYY-MM-16).
     */
    function currentCutoffKey() {
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        return now.getDate() <= 15 ? `${now.getFullYear()}-${month}-01` : `${now.getFullYear()}-${month}-16`;
    }
    /**
     * Steps a cutoff key back by one semi-monthly period.
     */
    function previousCutoffKey(key) {
        const [y, m, d] = key.split("-").map(Number);
        if (d === 16)
            return `${y}-${String(m).padStart(2, "0")}-01`;
        const prev = new Date(y, m - 2, 16);
        return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-16`;
    }
    /**
     * Formats a cutoff key into its period-select display label.
     */
    function cutoffOptionLabel(key) {
        const [y, m, d] = key.split("-").map(Number);
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        if (d === 1)
            return `${months[m - 1]} 1 – 15, ${y}`;
        const lastDay = new Date(y, m, 0).getDate();
        return `${months[m - 1]} 16 – ${lastDay}, ${y}`;
    }
    /**
     * Rebuilds the period select with the most recent 12 semi-monthly cutoffs using cutoff keys as values.
     */
    function populatePeriodOptions(periodSelect) {
        const keys = [];
        let key = currentCutoffKey();
        for (let i = 0; i < 12; i++) {
            keys.push(key);
            key = previousCutoffKey(key);
        }
        periodSelect.innerHTML = "";
        for (const cutoff of keys) {
            const option = document.createElement("option");
            option.value = cutoff;
            option.textContent = cutoffOptionLabel(cutoff);
            periodSelect.appendChild(option);
        }
    }
    /**
     * Hydrates header titles, restores synced cutoff and role state, and binds event dispatchers.
     */
    function initHeader(container) {
        const eyebrow = container.dataset.eyebrow || "EJDalanon Incorporated";
        const title = container.dataset.title || "Payroll Dashboard";
        const showPeriod = container.dataset.showPeriod !== "false";
        let activeRole = resolveActiveRole(container.dataset.user);
        try {
            sessionStorage.setItem(ROLE_STORAGE_KEY, activeRole);
        }
        catch {
            activeRole = resolveActiveRole(container.dataset.user);
        }
        const eyebrowEl = container.querySelector("#headerEyebrow");
        const titleEl = container.querySelector("#headerTitle");
        const periodControl = container.querySelector("#periodControl");
        const periodSelect = container.querySelector("#periodSelect");
        if (eyebrowEl)
            eyebrowEl.textContent = eyebrow;
        if (titleEl)
            titleEl.textContent = title;
        if (periodControl)
            periodControl.hidden = !showPeriod;
        syncRoleButtons(container, activeRole);
        container.querySelectorAll(".role-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                const nextRole = btn.dataset.role === "HR" ? "HR" : "FINANCE";
                if (nextRole === activeRole)
                    return;
                activeRole = nextRole;
                try {
                    sessionStorage.setItem(ROLE_STORAGE_KEY, activeRole);
                }
                catch {
                    syncRoleButtons(container, activeRole);
                }
                syncRoleButtons(container, activeRole);
                document.dispatchEvent(new CustomEvent("rolechange", {
                    detail: { role: activeRole },
                }));
            });
        });
        if (periodSelect) {
            populatePeriodOptions(periodSelect);
            const savedPeriod = resolveSavedPeriod();
            if (savedPeriod && Array.from(periodSelect.options).some((opt) => opt.value === savedPeriod)) {
                periodSelect.value = savedPeriod;
            }
            if (showPeriod) {
                periodSelect.addEventListener("change", () => {
                    try {
                        sessionStorage.setItem(PERIOD_STORAGE_KEY, periodSelect.value);
                    }
                    catch {
                        document.dispatchEvent(new CustomEvent("periodchange", {
                            detail: { period: periodSelect.value },
                        }));
                        return;
                    }
                    document.dispatchEvent(new CustomEvent("periodchange", {
                        detail: { period: periodSelect.value },
                    }));
                });
                document.dispatchEvent(new CustomEvent("headerready", {
                    detail: { period: periodSelect.value, role: activeRole },
                }));
            }
        }
    }
    /**
     * Loads Header.html from basePath with an inline fallback for file:// or offline usage.
     */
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
