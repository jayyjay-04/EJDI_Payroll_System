export function initTheme() {
    const stored = localStorage.getItem("ejdi_theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = stored === "dark" || stored === "light" ? stored : prefersDark ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    mountThemeToggle();
    syncThemeToggle(theme);
}
export function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("ejdi_theme", next);
    syncThemeToggle(next);
}
export function getActiveTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}
function syncThemeToggle(theme) {
    const btn = document.getElementById("ejdi-global-theme-toggle");
    if (btn) {
        btn.textContent = theme === "dark" ? "LIGHT MODE" : "DARK MODE";
        btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
    }
}
function injectToggleStyle() {
    if (document.getElementById("ejdi-theme-toggle-style"))
        return;
    const style = document.createElement("style");
    style.id = "ejdi-theme-toggle-style";
    style.textContent = "@media print { #ejdi-global-theme-toggle { display: none !important; } }";
    document.head.appendChild(style);
}
function createFixed() {
    if (document.getElementById("ejdi-global-theme-toggle"))
        return;
    const btn = document.createElement("button");
    btn.id = "ejdi-global-theme-toggle";
    btn.type = "button";
    btn.setAttribute("data-theme-toggle", "");
    btn.style.position = "fixed";
    btn.style.top = "16px";
    btn.style.right = "16px";
    btn.style.zIndex = "9999";
    btn.style.background = "var(--accent-fill, #0a0a0a)";
    btn.style.color = "var(--accent-text, #ffffff)";
    btn.style.border = "1px solid var(--border-strong, #0a0a0a)";
    btn.style.padding = "8px 14px";
    btn.style.fontSize = "11px";
    btn.style.fontWeight = "700";
    btn.style.letterSpacing = "0.08em";
    btn.style.textTransform = "uppercase";
    btn.style.cursor = "pointer";
    document.body.appendChild(btn);
    syncThemeToggle(getActiveTheme());
}
let themeToggleDelegationBound = false;
let sidebarSyncBound = false;
function mountThemeToggle() {
    injectToggleStyle();
    if (!themeToggleDelegationBound) {
        themeToggleDelegationBound = true;
        document.addEventListener("click", (event) => {
            const target = event.target;
            if (target && target.closest("[data-theme-toggle]")) {
                toggleTheme();
            }
        });
    }
    if (!sidebarSyncBound) {
        sidebarSyncBound = true;
        document.addEventListener("ejdi:sidebar-mounted", () => {
            syncThemeToggle(getActiveTheme());
        });
    }
    const existing = document.getElementById("ejdi-global-theme-toggle");
    if (existing) {
        syncThemeToggle(getActiveTheme());
        return;
    }
    if (document.getElementById("sidebar-container")) {
        return;
    }
    if (document.body) {
        createFixed();
    }
    else {
        document.addEventListener("DOMContentLoaded", createFixed, { once: true });
    }
}
const stored = localStorage.getItem("ejdi_theme");
const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
const initial = stored === "dark" || stored === "light" ? stored : prefersDark ? "dark" : "light";
document.documentElement.setAttribute("data-theme", initial);
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => mountThemeToggle(), { once: true });
}
else {
    mountThemeToggle();
}
