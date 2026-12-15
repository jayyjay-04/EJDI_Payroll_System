import { getSession } from "../shared/auth.js";
(() => {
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
        <div class="session-info" id="sessionInfo">
          <span class="session-user" id="sessionUser"></span>
          <span class="role-badge" id="roleBadge"></span>
        </div>
      </div>
    </header>
  `;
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
        const session = getSession();
        const activeRole = session?.permission ?? "HR";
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
        const sessionUserEl = container.querySelector("#sessionUser");
        const roleBadgeEl = container.querySelector("#roleBadge");
        if (sessionUserEl) {
            sessionUserEl.textContent = session ? `${session.user} · ${session.role}` : "Not signed in";
        }
        if (roleBadgeEl) {
            roleBadgeEl.textContent = activeRole;
            roleBadgeEl.hidden = !session;
        }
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
