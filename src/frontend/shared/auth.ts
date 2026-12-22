export interface UserSession {
  token: string;
  role: string;
  permission: "FINANCE" | "HR";
  user: string;
  employeeId: string;
  /** Populated by the GAS-injected session payload for badge fallbacks. */
  email?: string;
  name?: string;
}

import { gasCall } from "./sheetsApi.js";

const TOKEN_KEY = "ejdi_token";
const ROLE_KEY = "ejdi_role";
const PREVIEW_ROLE_KEY = "ejdi_preview_role";
const USER_KEY = "ejdi_user";
const EMP_ID_KEY = "ejdi_employee_id";
const GAS_URL =
  "https://script.google.com/macros/s/AKfycbwZTCFk5YqaSoou0OZpcGhYXByzZWBM-UpLswkOqSV8r9l2nkphza0sgMtCjnkERDZ09Q/exec";

/**
 * In-memory session fallback for Google Apps Script iframe contexts where
 * sessionStorage/localStorage is cleared across rotating script.googleusercontent.com subdomains.
 */
let memorySession: { token: string; role: string; permission: "FINANCE" | "HR"; user: string; employeeId: string } | null = null;

export function setMemorySession(session: UserSession): void {
  memorySession = { ...session };
}

export function getMemorySession(): { token: string; role: string; permission: "FINANCE" | "HR"; user: string; employeeId: string } | null {
  return memorySession;
}

export function clearMemorySession(): void {
  memorySession = null;
}

function resolveLoginUrl(): string {
  try {
    const gasUrl = (window as { __GAS_APP_URL__?: string }).__GAS_APP_URL__;
    if (gasUrl) return `${gasUrl}?page=Login`;
    return new URL("../../Auth/Login.html", window.location.href).href;
  } catch {
    return "../../Auth/Login.html";
  }
}

export function readUrlToken(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("token") || null;
  } catch {
    return null;
  }
}

export function isGasMode(): boolean {
  try {
    const win = window as unknown as {
      __GAS_APP_URL__?: string;
      google?: { script?: { run?: unknown } } | undefined;
    };
    return !!(
      win.__GAS_APP_URL__ ||
      win.google?.script?.run
    );
  } catch {
    return false;
  }
}

/**
 * Navigates to a URL inside the parent/top frame in GAS mode (avoids the
 * sandboxed iframe white screen), falling back to the current location.
 */
export function gasNavigate(url: string): void {
  try {
    if (isGasMode() && window.top && window.top !== window) {
      window.top.location.href = url;
      return;
    }
  } catch {
    /* Fall through to normal navigation */
  }
  window.location.href = url;
}

/**
 * Returns the active authenticated session or null if logged out.
 * Checks sessionStorage (local/GitHub Pages), then in-memory fallback (GAS),
 * then the injected / URL session token (GAS).
 */
export function getSession(): UserSession | null {
  // 1. Server-injected verified session object (GAS, via ?token= validated in doGet)
  try {
    const injected = (
      window as unknown as {
        __GAS_SESSION__?: (UserSession & { email?: string }) | null;
      }
    ).__GAS_SESSION__;
    if (injected && injected.token) {
      return { ...injected, user: injected.user || injected.email || "" };
    }
  } catch {
    /* Ignore */
  }

  // 2. sessionStorage (normal local / GitHub Pages mode)
  try {
    const token = sessionStorage.getItem(TOKEN_KEY) || "";
    const role = sessionStorage.getItem(ROLE_KEY) || "";
    const user = sessionStorage.getItem(USER_KEY) || "";
    if (token && role && user) {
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
    }
  } catch {
    /* Ignore storage errors */
  }

  // 3. In-memory fallback (GAS mode, populated from URL/injected token)
  try {
    const mem = getMemorySession();
    if (mem?.token) {
      return { ...mem };
    }
  } catch {
    /* Ignore */
  }

  // 4. Injected GAS token or URL ?token= (GAS mode, no full session yet)
  try {
    const injected = (window as { __GAS_SESSION_TOKEN__?: string }).__GAS_SESSION_TOKEN__ || "";
    const urlToken = readUrlToken() || "";
    const token = injected || urlToken;
    if (token) {
      return {
        token,
        role: "",
        permission: "HR",
        user: "",
        employeeId: "",
      };
    }
  } catch {
    /* Ignore */
  }

  return null;
}

/**
 * Safe actor label for audit stamps: session email/name/role with a storage
 * fallback, never "undefined"/blank. Used by log writers for Action By / UpdatedBy.
 */
export function getActorLabel(): string {
  const session = getSession();
  const candidates = [session?.email, session?.name, session?.role];
  for (const v of candidates) {
    if (v && String(v).trim()) return String(v).trim();
  }
  try {
    const u = sessionStorage.getItem("ejdi_user");
    if (u && String(u).trim()) return String(u).trim();
  } catch {
    /* Ignore storage errors */
  }
  return "System";
}

/**
 * Enforces an active session. In GAS mode, a token from the URL or template
 * injection means the user is mid-session — do not auto-redirect to Login.
 * Let the page load and let server-side data calls validate the token.
 */
export function requireAuth(loginPath = resolveLoginUrl()): UserSession {
  const verify = (): UserSession => {
    const session = getSession();
    if (!session) {
      gasNavigate(loginPath);
      throw new Error("Unauthenticated access — redirecting to login.");
    }
    document.documentElement.style.visibility = "visible";
    return session;
  };

  window.addEventListener("pageshow", (event) => {
    if (event.persisted && !getSession()) {
      gasNavigate(loginPath);
    }
  });

  return verify();
}

/**
 * Invalidates the server session token, clears all storage + memory, and redirects to Login.
 */
export async function logoutAndRedirect(loginPath = resolveLoginUrl()): Promise<void> {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY) || (getMemorySession()?.token ?? "");
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(ROLE_KEY);
    sessionStorage.removeItem(PREVIEW_ROLE_KEY);
    sessionStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(EMP_ID_KEY);
    clearMemorySession();

    if (token) {
      if (isGasMode()) {
        try {
          await gasCall("serverLogout", token);
        } catch {
          /* Ignore logout failures; local state is cleared regardless */
        }
      } else {
        await fetch(GAS_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ action: "logout", token }),
        }).catch(() => undefined);
      }
    }
  } catch {
    /* Ignore storage errors */
  }
  gasNavigate(loginPath);
}
