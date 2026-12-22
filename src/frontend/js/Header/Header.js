import { getSession } from "../shared/auth.js";
import { getCurrentCutoffKey, getCutoffLabel, previousCutoffKey, } from "../shared/payrollEngine.js";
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
     * Rebuilds the period select with the most recent 12 semi-monthly cutoffs using cutoff keys as values.
     */
    function populatePeriodOptions(periodSelect) {
        const keys = [];
        let key = getCurrentCutoffKey();
        for (let i = 0; i < 12; i++) {
            keys.push(key);
            key = previousCutoffKey(key);
        }
        periodSelect.innerHTML = "";
        for (const cutoff of keys) {
            const option = document.createElement("option");
            option.value = cutoff;
            option.textContent = getCutoffLabel(cutoff);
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
            if (!session) {
                sessionUserEl.textContent = "Not signed in";
            }
            else {
                const name = session.user || session.email || session.name || "Signed in user";
                const role = session.role || "User";
                sessionUserEl.textContent = `${name} · ${role}`;
            }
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
            document.addEventListener("cutoffconfigchange", () => {
                const currentVal = periodSelect.value;
                populatePeriodOptions(periodSelect);
                if (currentVal && Array.from(periodSelect.options).some((opt) => opt.value === currentVal)) {
                    periodSelect.value = currentVal;
                }
            });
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
        if (window.location.protocol === "file:" ||
            Boolean(window.__GAS_APP_URL__)) {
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
