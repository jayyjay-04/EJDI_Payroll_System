const TOKEN_KEY = "ejdi_token";
const ROLE_KEY = "ejdi_role";
const PREVIEW_ROLE_KEY = "ejdi_preview_role";
const USER_KEY = "ejdi_user";
const EMP_ID_KEY = "ejdi_employee_id";
const GAS_URL = "https://script.google.com/macros/s/AKfycbwZTCFk5YqaSoou0OZpcGhYXByzZWBM-UpLswkOqSV8r9l2nkphza0sgMtCjnkERDZ09Q/exec";
function resolveLoginUrl() {
    try {
        return new URL("../../Auth/Login.html", window.location.href).href;
    }
    catch {
        return "../../Auth/Login.html";
    }
}
/**
 * Returns the active authenticated session or null if logged out.
 */
export function getSession() {
    try {
        const token = sessionStorage.getItem(TOKEN_KEY) || "";
        const role = sessionStorage.getItem(ROLE_KEY) || "";
        const user = sessionStorage.getItem(USER_KEY) || "";
        if (!token || !role || !user)
            return null;
        const permission = role === "Admin" || role === "Dev" || role === "FINANCE" ? "FINANCE" : "HR";
        sessionStorage.setItem(PREVIEW_ROLE_KEY, permission);
        return {
            token,
            role,
            permission,
            user,
            employeeId: sessionStorage.getItem(EMP_ID_KEY) || "",
        };
    }
    catch {
        return null;
    }
}
/**
 * Enforces an active session immediately and on browser Back/Forward restoration.
 */
export function requireAuth(loginPath = resolveLoginUrl()) {
    const verify = () => {
        const session = getSession();
        if (!session) {
            window.location.replace(loginPath);
            throw new Error("Unauthenticated access — redirecting to login.");
        }
        document.documentElement.style.visibility = "visible";
        return session;
    };
    // Re-check if user clicks the browser Back button after logging out
    window.addEventListener("pageshow", (event) => {
        if (event.persisted && !getSession()) {
            window.location.replace(loginPath);
        }
    });
    return verify();
}
/**
 * Invalidates the server session token, clears sessionStorage, and redirects to Login.html.
 */
export async function logoutAndRedirect(loginPath = resolveLoginUrl()) {
    try {
        const token = sessionStorage.getItem(TOKEN_KEY) || "";
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(ROLE_KEY);
        sessionStorage.removeItem(PREVIEW_ROLE_KEY);
        sessionStorage.removeItem(USER_KEY);
        sessionStorage.removeItem(EMP_ID_KEY);
        if (token) {
            await fetch(GAS_URL, {
                method: "POST",
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify({ action: "logout", token }),
            }).catch(() => undefined);
        }
    }
    catch {
        /* Ignore storage errors */
    }
    window.location.replace(loginPath);
}
