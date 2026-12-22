interface GoogleCredentialResponse {
  credential?: string;
}

interface LoginApiResponse {
  ok: boolean;
  authorized?: boolean;
  found?: boolean;
  autoAuthorized?: boolean;
  token?: string;
  role?: string;
  permission?: "FINANCE" | "HR";
  email?: string;
  employeeId?: number | null;
  error?: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: GoogleCredentialResponse) => void;
            auto_select?: boolean;
          }) => void;
          prompt: () => void;
        };
      };
    };
  }
}

const GAS_APP_URL = (window as { __GAS_APP_URL__?: string }).__GAS_APP_URL__ || "";
const LANDING_URL = GAS_APP_URL
  ? `${GAS_APP_URL}?page=Landing_Page`
  : "../Dashboard/Landing_Page/Landing_Page.html";
const GAS_URL =
  "https://script.google.com/macros/s/AKfycbwZTCFk5YqaSoou0OZpcGhYXByzZWBM-UpLswkOqSV8r9l2nkphza0sgMtCjnkERDZ09Q/exec";

/**
 * Decodes the email claim from a Google Identity Services JWT credential payload.
 */
function parseJwtEmail(token: string): string {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return "";
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
        .join("")
    );
    const parsed = JSON.parse(jsonPayload) as { email?: string };
    return String(parsed.email ?? "").trim().toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Persists the verified session token and RBAC permissions, then redirects to the Dashboard.
 * In GAS mode the token is appended as ?token= so the next HtmlService load can restore the session.
 */
function createSessionAndRedirect(
  session: {
    token: string;
    role: string;
    permission: "FINANCE" | "HR";
    email: string;
    employeeId?: number | null;
  },
  remember: boolean
): void {
  try {
    sessionStorage.setItem("ejdi_token", session.token);
    sessionStorage.setItem("ejdi_role", session.role);
    sessionStorage.setItem("ejdi_preview_role", session.permission);
    sessionStorage.setItem("ejdi_user", session.email);
    if (session.employeeId != null) {
      sessionStorage.setItem("ejdi_employee_id", String(session.employeeId));
    }
    if (remember) {
      localStorage.setItem("ejdi_remember_user", session.email);
    } else {
      localStorage.removeItem("ejdi_remember_user");
    }
  } catch {
    /* Ignore storage errors in restricted contexts */
  }
  const gasUrl = GAS_APP_URL
    ? `${GAS_APP_URL}?page=Landing_Page&token=${encodeURIComponent(session.token)}`
    : LANDING_URL;
  try {
    const top = window.top as Window | null;
    if (top && top !== window) {
      top.location.href = gasUrl;
      return;
    }
  } catch {
    /* Fall through to same-window navigation */
  }
  window.location.href = gasUrl;
}

/**
 * Initializes the Login page with server-side credential verification and Google account detection.
 */
async function initLoginBridge(): Promise<void> {
  const form = document.getElementById("loginForm") as HTMLFormElement | null;
  const roleSelect = document.getElementById("role") as HTMLSelectElement | null;
  const usernameInput = document.getElementById("username") as HTMLInputElement | null;
  const passwordInput = document.getElementById("password") as HTMLInputElement | null;
  const togglePasswordBtn = document.getElementById("togglePassword") as HTMLButtonElement | null;
  const forgotLink = document.getElementById("forgotLink") as HTMLAnchorElement | null;
  const rememberCheckbox = document.getElementById("remember") as HTMLInputElement | null;
  const formMessage = document.getElementById("formMessage") as HTMLElement | null;
  const submitBtn = form?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null;

  if (
    !form ||
    !roleSelect ||
    !usernameInput ||
    !passwordInput ||
    !togglePasswordBtn ||
    !forgotLink ||
    !formMessage
  ) {
    return;
  }

  let lockedRole = "";

  const showMessage = (text: string, isError = false): void => {
    formMessage.className = isError ? "form-message error" : "form-message";
    formMessage.textContent = text;
  };

  /**
   * Evaluates a detected Google email on the server and applies Admin bypass or Manager/Dev lock.
   */
  const applyGoogleEmailPolicy = async (detectedEmail: string): Promise<void> => {
    const normalized = detectedEmail.trim().toLowerCase();
    if (!normalized) return;

    showMessage(`Verifying Google account (${normalized})...`);
    try {
      const response = await fetch(GAS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "verifyGoogleEmail", email: normalized }),
      });
      const result = (await response.json()) as LoginApiResponse;

      if (!result.ok || !result.found) {
        showMessage(
          `Unauthorized Google account (${detectedEmail}). Access is restricted to registered EJDI personnel.`,
          true
        );
        window.alert(`Unauthorized account: ${detectedEmail} is not registered in the Access sheet.`);
        return;
      }

      if (result.autoAuthorized && result.token && result.role && result.permission && result.email) {
        showMessage(`Admin verified (${result.email}). Entering EJDI Payroll System...`);
        createSessionAndRedirect(
          {
            token: result.token,
            role: result.role,
            permission: result.permission,
            email: result.email,
            employeeId: result.employeeId,
          },
          Boolean(rememberCheckbox?.checked)
        );
        return;
      }

      if (result.role && result.email) {
        lockedRole = result.role;
        roleSelect.value = result.role;
        roleSelect.disabled = true;
        usernameInput.value = result.email;
        usernameInput.readOnly = true;
        showMessage(`Google account detected (${result.role}). Enter your password to continue.`);
        passwordInput.focus();
      }
    } catch {
      showMessage("Unable to verify Google account with server.", true);
    }
  };

  togglePasswordBtn.addEventListener("click", () => {
    const isHidden = passwordInput.type === "password";
    passwordInput.type = isHidden ? "text" : "password";
    togglePasswordBtn.textContent = isHidden ? "Hide" : "Show";
    togglePasswordBtn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
  });

  forgotLink.addEventListener("click", (event: MouseEvent) => {
    event.preventDefault();
    showMessage("Please contact your EJDI Payroll Admin to reset your Access sheet password.");
  });

  try {
    const remembered = localStorage.getItem("ejdi_remember_user");
    if (remembered && !usernameInput.value) {
      usernameInput.value = remembered;
      if (rememberCheckbox) rememberCheckbox.checked = true;
    }
  } catch {
    /* Ignore storage read errors */
  }

  const googleClientId = document.body.dataset.googleClientId || "";
  if (googleClientId && window.google?.accounts?.id) {
    window.google.accounts.id.initialize({
      client_id: googleClientId,
      auto_select: true,
      callback: (response: GoogleCredentialResponse) => {
        if (response.credential) {
          const email = parseJwtEmail(response.credential);
          if (email) {
            void applyGoogleEmailPolicy(email);
          }
        }
      },
    });
    window.google.accounts.id.prompt();
  }

  form.addEventListener("submit", async (event: SubmitEvent) => {
    event.preventDefault();
    const role = (lockedRole || roleSelect.value).trim();
    const identifier = usernameInput.value.trim().toLowerCase();
    const password = passwordInput.value;

    if (!role || !identifier || !password) {
      showMessage(
        "Please select your role and enter your Email / Employee ID and password.",
        true
      );
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    showMessage("Verifying credentials...");

    try {
      const response = await fetch(GAS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "verifyLogin", role, email: identifier, password }),
      });
      const result = (await response.json()) as LoginApiResponse;

      if (!result.ok || !result.authorized || !result.token || !result.role || !result.permission || !result.email) {
        showMessage("Invalid credentials. Please retry.", true);
        passwordInput.focus();
        return;
      }

      showMessage(`Verified (${result.role}). Entering EJDI Payroll System...`);
      window.setTimeout(() => {
        createSessionAndRedirect(
          {
            token: result.token!,
            role: result.role!,
            permission: result.permission!,
            email: result.email!,
            employeeId: result.employeeId,
          },
          Boolean(rememberCheckbox?.checked)
        );
      }, 250);
    } catch {
      showMessage("Connection error while verifying credentials. Please try again.", true);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

void initLoginBridge();

export {};