import { PayrollStore } from "../shared/store.js";

export interface AccessRecord {
  TimeStamp: string;
  Access: "Admin" | "Manager" | "Dev" | string;
  Email: string;
  "Employee ID"?: string;
  Password?: string;
}

interface GoogleCredentialResponse {
  credential?: string;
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

const LANDING_URL = "../Dashboard/Landing_Page/Landing_Page.html";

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
 * Persists the authenticated user session and redirects to the Executive Dashboard.
 */
function createSessionAndRedirect(role: string, emailOrId: string, remember: boolean): void {
  try {
    sessionStorage.setItem("ejdi_role", role);
    sessionStorage.setItem("ejdi_user", emailOrId);
    if (remember) {
      localStorage.setItem("ejdi_remember_user", emailOrId);
    } else {
      localStorage.removeItem("ejdi_remember_user");
    }
  } catch {
    /* Ignore storage errors in restricted contexts */
  }
  window.location.href = LANDING_URL;
}

/**
 * Initializes the Login page with Access sheet verification and Google account detection.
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

  let accessRecords: AccessRecord[] = [];
  let googleLockedRecord: AccessRecord | null = null;

  /**
   * Displays a status or error message on the login form.
   */
  const showMessage = (text: string, isError = false): void => {
    formMessage.className = isError ? "form-message error" : "form-message";
    formMessage.textContent = text;
  };

  /**
   * Evaluates a detected Google email against the Access sheet and applies Admin bypass or Manager/Dev lock.
   */
  const applyGoogleEmailPolicy = (detectedEmail: string): void => {
    const normalized = detectedEmail.trim().toLowerCase();
    if (!normalized) return;

    const match = accessRecords.find(
      (rec) => String(rec.Email ?? "").trim().toLowerCase() === normalized
    );

    if (!match) {
      showMessage(
        `Unauthorized Google account (${detectedEmail}). Access is restricted to registered EJDI personnel.`,
        true
      );
      window.alert(`Unauthorized account: ${detectedEmail} is not registered in the Access sheet.`);
      return;
    }

    const role = String(match.Access ?? "").trim();
    if (role === "Admin") {
      showMessage(`Admin verified (${match.Email}). Entering EJDI Payroll System...`);
      createSessionAndRedirect("Admin", match.Email, Boolean(rememberCheckbox?.checked));
      return;
    }

    if (role === "Manager" || role === "Dev") {
      googleLockedRecord = match;
      roleSelect.value = role;
      roleSelect.disabled = true;
      usernameInput.value = match.Email;
      usernameInput.readOnly = true;
      showMessage(`Google account detected (${role}). Enter your password to continue.`);
      passwordInput.focus();
      return;
    }

    showMessage(`Unsupported access role "${role}" for ${detectedEmail}.`, true);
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

  try {
    accessRecords = await PayrollStore.getTable<AccessRecord>("Access");
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unable to connect to Access sheet.";
    showMessage(message, true);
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
            applyGoogleEmailPolicy(email);
          }
        }
      },
    });
    window.google.accounts.id.prompt();
  }

  const params = new URLSearchParams(window.location.search);
  const queryEmail = params.get("email");
  if (queryEmail && accessRecords.length > 0) {
    applyGoogleEmailPolicy(queryEmail);
  }

  form.addEventListener("submit", async (event: SubmitEvent) => {
    event.preventDefault();
    const role = (googleLockedRecord?.Access || roleSelect.value).trim();
    const identifier = usernameInput.value.trim().toLowerCase();
    const password = passwordInput.value;

    if (!role || !identifier || !password) {
      showMessage(
        "Please select your role and enter your Email / Employee ID and password.",
        true
      );
      return;
    }

    if (accessRecords.length === 0) {
      try {
        accessRecords = await PayrollStore.getTable<AccessRecord>("Access", {
          forceRefresh: true,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to load Access table.";
        showMessage(message, true);
        return;
      }
    }

    const matchedUser = accessRecords.find((rec) => {
      const recRole = String(rec.Access ?? "").trim();
      const recEmail = String(rec.Email ?? "").trim().toLowerCase();
      const recEmpId = String(rec["Employee ID"] ?? "").trim().toLowerCase();
      return recRole === role && (recEmail === identifier || (recEmpId !== "" && recEmpId === identifier));
    });

    if (!matchedUser) {
      showMessage("Invalid role or unregistered Email / Employee ID.", true);
      return;
    }

    const expectedPassword = String(matchedUser.Password ?? "");
    if (expectedPassword && password !== expectedPassword) {
      showMessage("Incorrect password for this account. Please retry.", true);
      passwordInput.focus();
      return;
    }

    showMessage(`Verified (${matchedUser.Access}). Entering EJDI Payroll System...`);
    window.setTimeout(() => {
      createSessionAndRedirect(
        matchedUser.Access,
        matchedUser.Email,
        Boolean(rememberCheckbox?.checked)
      );
    }, 250);
  });
}

void initLoginBridge();
