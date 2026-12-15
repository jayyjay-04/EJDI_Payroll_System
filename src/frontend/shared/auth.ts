export interface UserSession {
  token: string;
  role: string;
  permission: "FINANCE" | "HR";
  user: string;
  employeeId: string;
}

const TOKEN_KEY = "ejdi_token";
const ROLE_KEY = "ejdi_role";
const PREVIEW_ROLE_KEY = "ejdi_preview_role";
const USER_KEY = "ejdi_user";
const EMP_ID_KEY = "ejdi_employee_id";
const GAS_URL =
  "https://script.google.com/macros/s/AKfycbxE9_fxaI-tnj6PWQa1Rbfhq0zc2QOhMF9JnjONtHPcoIHxH4XOyXauXrEZwVdXqvWNtQ/exec";

/**
 * Returns the active authenticated session or null if not logged in.
 * Synchronizes ejdi_preview_role with the verified permission tier.
 */
export function getSession(): UserSession | null {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY) || "";
    const role = sessionStorage.getItem(ROLE_KEY) || "";
    const user = sessionStorage.getItem(USER_KEY) || "";
    if (!token || !role || !user) return null;

    const permission: "FINANCE" | "HR" =
      role === "Admin" || role === "Dev" || role === "FINANCE" ? "FINANCE" : "HR";

    sessionStorage.setItem(PREVIEW_ROLE_KEY, permission);

    return {
      token,
      role,
      permission,
      user,
      employeeId: sessionStorage.getItem(EMP_ID_KEY) || "",
    };
  } catch {
    return null;
  }
}

/**
 * Enforces an active login session on protected pages, redirecting to Login.html if absent.
 */
export function requireAuth(loginPath = "../../Auth/Login.html"): UserSession {
  const session = getSession();
  if (!session) {
    window.location.replace(loginPath);
    throw new Error("Unauthenticated access — redirecting to login.");
  }
  return session;
}

/**
 * Invalidates the backend session token, clears sessionStorage, and redirects to Login.html.
 */
export async function logoutAndRedirect(loginPath = "../../Auth/Login.html"): Promise<void> {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY) || "";
    if (token) {
      await fetch(GAS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "logout", token }),
      }).catch(() => undefined);
    }
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(ROLE_KEY);
    sessionStorage.removeItem(PREVIEW_ROLE_KEY);
    sessionStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(EMP_ID_KEY);
  } catch {
    /* Ignore storage errors */
  }
  window.location.replace(loginPath);
}