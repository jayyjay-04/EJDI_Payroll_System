export function initTheme() {
    const stored = localStorage.getItem("ejdi_theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = stored === "dark" || stored === "light" ? stored : prefersDark ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    syncThemeToggle(theme);
}
export function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("ejdi_theme", next);
    syncThemeToggle(next);
}
function syncThemeToggle(theme) {
    const buttons = document.querySelectorAll("[data-theme-toggle]");
    buttons.forEach((btn) => {
        btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
        btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
    });
}
