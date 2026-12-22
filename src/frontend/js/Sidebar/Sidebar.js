import { logoutAndRedirect } from "../shared/auth.js";
(() => {
    const FALLBACK_SIDEBAR_HTML = `
    <aside class="sidebar" id="sidebar" aria-label="Primary Navigation">
      <div class="sidebar-brand">
        <div class="ejdi-badge" aria-hidden="true">EJD</div>
        <div class="brand-text">
          <span class="brand-title">EJDI</span>
          <span class="brand-sub">Payroll System</span>
        </div>
      </div>
      <nav class="sidebar-nav">
        <a href="../../Dashboard/Landing_Page/Landing_Page.html" class="nav-item" data-section="Dashboard" data-route="/Dashboard/Landing_Page/Landing_Page.html">Dashboard</a>
        <a href="../../Modules/Master_Data/Master_Data.html" class="nav-item" data-section="Master Data & Setup" data-route="/Modules/Master_Data/Master_Data.html">1. Master Data &amp; Setup</a>
        <a href="../../Modules/Attendance_DTR/Attendance_DTR.html" class="nav-item" data-section="Attendance / DTR Input" data-route="/Modules/Attendance_DTR/Attendance_DTR.html">2. Attendance &amp; DTR</a>
        <a href="../../Modules/DTR_Audit/DTR_Audit.html" class="nav-item" data-section="DTR Audit & Adjustments" data-route="/Modules/DTR_Audit/DTR_Audit.html">3. DTR Audit &amp; Disputes</a>
        <a href="../../Modules/Payroll_Generation/Payroll_Generation.html" class="nav-item" data-section="Payroll Generation & Approval" data-route="/Modules/Payroll_Generation/Payroll_Generation.html">4. Payroll Generation</a>
        <a href="../../Modules/Reports_Payslips/Reports_Payslips.html" class="nav-item" data-section="Distribution & Reporting" data-route="/Modules/Reports_Payslips/Reports_Payslips.html">5. Reports &amp; Payslips</a>
      </nav>
      <div class="sidebar-footer">
        <button type="button" id="ejdi-global-theme-toggle" data-theme-toggle class="theme-toggle-btn">DARK MODE</button>
        <div class="db-status">
          <span class="status-dot" aria-hidden="true"></span>
          <span>Google Sheets · Live</span>
        </div>
        <a href="../../Auth/Login.html" class="logout-link" id="sidebarLogout">Sign Out</a>
      </div>
    </aside>
  `;
    /**
     * Toggles the mobile navigation drawer visibility and updates aria-expanded state.
     */
    function setDrawerOpen(sidebar, isOpen) {
        sidebar.classList.toggle("open", isOpen);
        const menuToggle = document.getElementById("menuToggle");
        if (menuToggle) {
            menuToggle.setAttribute("aria-expanded", String(isOpen));
        }
    }
    /**
     * Resolves sidebar links, highlights the active stage, and binds drawer and sign-out handlers.
     */
    function initSidebar(container, basePath, activeSection) {
        const sidebar = container.querySelector("#sidebar");
        const navItems = container.querySelectorAll(".nav-item");
        const logoutLink = container.querySelector("#sidebarLogout");
        const gasUrl = window.__GAS_APP_URL__ || "";
        const sessionToken = window.__GAS_SESSION_TOKEN__ ||
            new URLSearchParams(window.location.search).get("token") ||
            "";
        const loginTarget = gasUrl ? `${gasUrl}?page=Login` : `${basePath}/Auth/Login.html`;
        if (logoutLink && (basePath || gasUrl)) {
            logoutLink.setAttribute("href", loginTarget);
            logoutLink.setAttribute("target", "_top");
            logoutLink.addEventListener("click", (event) => {
                event.preventDefault();
                try {
                    sessionStorage.removeItem("ejdi_period");
                }
                catch {
                    /* Ignore storage errors */
                }
                void logoutAndRedirect(loginTarget);
            });
        }
        navItems.forEach((item) => {
            const section = item.dataset.section || "";
            const route = item.dataset.route || "";
            if (gasUrl && route) {
                const pageMatch = route.match(/\/([^/]+)\.html$/i);
                if (pageMatch) {
                    const pageUrl = `${gasUrl}?page=${pageMatch[1]}${sessionToken ? `&token=${encodeURIComponent(sessionToken)}` : ""}`;
                    item.setAttribute("href", pageUrl);
                    item.setAttribute("target", "_top");
                    if (sessionToken) {
                        item.addEventListener("click", (event) => {
                            event.preventDefault();
                            const top = window.top;
                            if (top && top !== window) {
                                top.location.href = pageUrl;
                            }
                            else {
                                window.location.href = pageUrl;
                            }
                        });
                    }
                }
            }
            else if (basePath && route) {
                item.setAttribute("href", `${basePath}${route}`);
            }
            if (section === activeSection) {
                item.classList.add("active");
                item.setAttribute("aria-current", "page");
            }
            item.addEventListener("click", () => {
                if (sidebar && sidebar.classList.contains("open")) {
                    setDrawerOpen(sidebar, false);
                }
            });
        });
        if (sidebar) {
            document.addEventListener("click", (event) => {
                const target = event.target;
                if (!target)
                    return;
                if (target.closest("#menuToggle")) {
                    event.stopPropagation();
                    const willOpen = !sidebar.classList.contains("open");
                    setDrawerOpen(sidebar, willOpen);
                    if (willOpen) {
                        sidebar.querySelector(".nav-item")?.focus();
                    }
                    return;
                }
                if (sidebar.classList.contains("open") && !sidebar.contains(target)) {
                    setDrawerOpen(sidebar, false);
                }
            });
            document.addEventListener("keydown", (event) => {
                if (event.key === "Escape" && sidebar.classList.contains("open")) {
                    setDrawerOpen(sidebar, false);
                }
            });
        }
        document.dispatchEvent(new CustomEvent("ejdi:sidebar-mounted"));
    }
    /**
     * Loads Sidebar.html from basePath with an inline fallback for file:// or offline usage.
     */
    function mountSidebar() {
        const container = document.getElementById("sidebar-container");
        if (!container)
            return;
        const basePath = (container.dataset.basePath || "../..").replace(/\/+$/, "");
        const activeSection = container.dataset.active || "Dashboard";
        const sidebarUrl = `${basePath}/Sidebar/Sidebar.html`;
        if (window.location.protocol === "file:" ||
            Boolean(window.__GAS_APP_URL__)) {
            container.innerHTML = FALLBACK_SIDEBAR_HTML;
            initSidebar(container, basePath, activeSection);
            return;
        }
        fetch(sidebarUrl)
            .then((response) => {
            if (!response.ok) {
                throw new Error("Failed to load Sidebar.html");
            }
            return response.text();
        })
            .then((html) => {
            container.innerHTML = html;
            initSidebar(container, basePath, activeSection);
        })
            .catch(() => {
            container.innerHTML = FALLBACK_SIDEBAR_HTML;
            initSidebar(container, basePath, activeSection);
        });
    }
    mountSidebar();
})();
