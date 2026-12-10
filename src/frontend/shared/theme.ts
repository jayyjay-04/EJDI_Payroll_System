export function initTheme(): void {
  const stored = localStorage.getItem("ejdi_theme");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = stored === "dark" || stored === "light" ? stored : prefersDark ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", theme);
  syncThemeToggle(theme);
}

export function toggleTheme(): void {
  const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("ejdi_theme", next);
  syncThemeToggle(next);
}

export function getActiveTheme(): string {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function syncThemeToggle(theme: string): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]");
  buttons.forEach((btn) => {
    btn.textContent = theme === "dark" ? "LIGHT MODE" : "DARK MODE";
    btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
  });
}

initTheme();
