"use strict";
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
        <a href="#dashboard" class="nav-item" data-section="Dashboard">Dashboard</a>
        <a href="#master-data" class="nav-item" data-section="Master Data & Setup">1. Master Data &amp; Setup</a>
        <a href="#attendance-dtr" class="nav-item" data-section="Attendance / DTR Input">2. Attendance &amp; DTR</a>
        <a href="#dtr-audit" class="nav-item" data-section="DTR Audit & Adjustments">3. DTR Audit &amp; Disputes</a>
        <a href="#payroll-run" class="nav-item" data-section="Payroll Generation & Approval">4. Payroll Generation</a>
        <a href="#distribution" class="nav-item" data-section="Distribution & Reporting">5. Reports &amp; Payslips</a>
      </nav>
      <div class="sidebar-footer">
        <div class="db-status">
          <span class="status-dot" aria-hidden="true"></span>
          <span>Frontend Preview</span>
        </div>
        <a href="../../Auth/Login.html" class="logout-link" id="sidebarLogout">Sign Out</a>
      </div>
    </aside>
  `;
    function setDrawerOpen(sidebar, isOpen) {
        sidebar.classList.toggle("open", isOpen);
        const menuToggle = document.getElementById("menuToggle");
        if (menuToggle) {
            menuToggle.setAttribute("aria-expanded", String(isOpen));
        }
    }
    function initSidebar(container, basePath, activeSection) {
        const sidebar = container.querySelector("#sidebar");
        const navItems = container.querySelectorAll(".nav-item");
        const navNotice = document.getElementById("navNotice");
        const logoutLink = container.querySelector("#sidebarLogout");
        if (logoutLink && basePath) {
            logoutLink.setAttribute("href", `${basePath}/Auth/Login.html`);
            logoutLink.addEventListener("click", () => {
                try {
                    sessionStorage.removeItem("ejdi_role");
                    sessionStorage.removeItem("ejdi_user");
                }
                catch {
                    // Ignore storage errors
                }
            });
        }
        navItems.forEach((item) => {
            const section = item.dataset.section || "";
            if (section === activeSection) {
                item.classList.add("active");
            }
            item.addEventListener("click", (event) => {
                event.preventDefault();
                navItems.forEach((link) => link.classList.remove("active"));
                item.classList.add("active");
                if (navNotice) {
                    navNotice.textContent =
                        section === activeSection
                            ? ""
                            : `${section} module is not connected yet (frontend preview).`;
                }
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
                    setDrawerOpen(sidebar, !sidebar.classList.contains("open"));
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
    }
    function mountSidebar() {
        const container = document.getElementById("sidebar-container");
        if (!container)
            return;
        const basePath = (container.dataset.basePath || "../..").replace(/\/+$/, "");
        const activeSection = container.dataset.active || "Dashboard";
        const sidebarUrl = `${basePath}/Sidebar/Sidebar.html`;
        if (window.location.protocol === "file:") {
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
