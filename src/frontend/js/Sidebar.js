(function () {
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
        <a href="#employees" class="nav-item" data-section="Employees">Employees</a>
        <a href="#payroll" class="nav-item" data-section="Payroll Runs">Payroll Runs</a>
        <a href="#attendance" class="nav-item" data-section="Attendance">Attendance</a>
        <a href="#reports" class="nav-item" data-section="Reports">Reports</a>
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

  function initSidebar(container, basePath, activeSection) {
    const sidebar = container.querySelector("#sidebar");
    const menuToggle = document.getElementById("menuToggle");
    const navItems = container.querySelectorAll(".nav-item");
    const navNotice = document.getElementById("navNotice");
    const logoutLink = container.querySelector("#sidebarLogout");

    if (logoutLink && basePath) {
      logoutLink.setAttribute("href", basePath + "/Auth/Login.html");
    }

    navItems.forEach(function (item) {
      const section = item.getAttribute("data-section") || "";
      if (section === activeSection) {
        item.classList.add("active");
      }

      item.addEventListener("click", function (event) {
        event.preventDefault();
        navItems.forEach(function (link) {
          link.classList.remove("active");
        });
        item.classList.add("active");

        if (navNotice) {
          navNotice.textContent =
            section === activeSection
              ? ""
              : section + " module is not connected yet (frontend preview).";
        }

        if (sidebar && sidebar.classList.contains("open")) {
          sidebar.classList.remove("open");
          if (menuToggle) {
            menuToggle.setAttribute("aria-expanded", "false");
          }
        }
      });
    });

    if (menuToggle && sidebar) {
      menuToggle.addEventListener("click", function (event) {
        event.stopPropagation();
        const isOpen = sidebar.classList.toggle("open");
        menuToggle.setAttribute("aria-expanded", String(isOpen));
      });

      document.addEventListener("click", function (event) {
        if (
          sidebar.classList.contains("open") &&
          !sidebar.contains(event.target) &&
          event.target !== menuToggle
        ) {
          sidebar.classList.remove("open");
          menuToggle.setAttribute("aria-expanded", "false");
        }
      });

      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && sidebar.classList.contains("open")) {
          sidebar.classList.remove("open");
          menuToggle.setAttribute("aria-expanded", "false");
        }
      });
    }
  }

  function mountSidebar() {
    const container = document.getElementById("sidebar-container");
    if (!container) {
      return;
    }

    const basePath = (container.getAttribute("data-base-path") || "../..").replace(/\/+$/, "");
    const activeSection = container.getAttribute("data-active") || "Dashboard";
    const sidebarUrl = basePath + "/Sidebar/Sidebar.html";

    if (window.location.protocol === "file:") {
      container.innerHTML = FALLBACK_SIDEBAR_HTML;
      initSidebar(container, basePath, activeSection);
      return;
    }

    fetch(sidebarUrl)
      .then(function (response) {
        if (!response.ok) {
          throw new Error("Failed to load Sidebar.html");
        }
        return response.text();
      })
      .then(function (html) {
        container.innerHTML = html;
        initSidebar(container, basePath, activeSection);
      })
      .catch(function () {
        container.innerHTML = FALLBACK_SIDEBAR_HTML;
        initSidebar(container, basePath, activeSection);
      });
  }

  mountSidebar();
})();
