(() => {
  const form = document.getElementById("loginForm") as HTMLFormElement | null;
  const usernameInput = document.getElementById("username") as HTMLInputElement | null;
  const passwordInput = document.getElementById("password") as HTMLInputElement | null;
  const togglePasswordBtn = document.getElementById(
    "togglePassword"
  ) as HTMLButtonElement | null;
  const forgotLink = document.getElementById("forgotLink") as HTMLAnchorElement | null;
  const formMessage = document.getElementById("formMessage") as HTMLElement | null;

  if (
    !form ||
    !usernameInput ||
    !passwordInput ||
    !togglePasswordBtn ||
    !forgotLink ||
    !formMessage
  ) {
    return;
  }

  togglePasswordBtn.addEventListener("click", () => {
    const isHidden = passwordInput.type === "password";
    passwordInput.type = isHidden ? "text" : "password";
    togglePasswordBtn.textContent = isHidden ? "Hide" : "Show";
    togglePasswordBtn.setAttribute(
      "aria-label",
      isHidden ? "Hide password" : "Show password"
    );
  });

  forgotLink.addEventListener("click", (event: MouseEvent) => {
    event.preventDefault();
    formMessage.className = "form-message";
    formMessage.textContent =
      "Please contact your EJDI Payroll administrator to reset your password.";
  });

  form.addEventListener("submit", (event: SubmitEvent) => {
    event.preventDefault();
    const username = usernameInput.value.trim();
    const password = passwordInput.value;

    if (!username || !password) {
      formMessage.className = "form-message error";
      formMessage.textContent =
        "Please enter both your Employee ID / Email and password.";
      return;
    }

    formMessage.className = "form-message";
    formMessage.textContent = "Signing in to EJDI Payroll System...";
  });
})();
