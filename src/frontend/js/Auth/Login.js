"use strict";
(() => {
    const form = document.getElementById("loginForm");
    const roleSelect = document.getElementById("role");
    const usernameInput = document.getElementById("username");
    const passwordInput = document.getElementById("password");
    const togglePasswordBtn = document.getElementById("togglePassword");
    const forgotLink = document.getElementById("forgotLink");
    const formMessage = document.getElementById("formMessage");
    if (!form ||
        !roleSelect ||
        !usernameInput ||
        !passwordInput ||
        !togglePasswordBtn ||
        !forgotLink ||
        !formMessage) {
        return;
    }
    togglePasswordBtn.addEventListener("click", () => {
        const isHidden = passwordInput.type === "password";
        passwordInput.type = isHidden ? "text" : "password";
        togglePasswordBtn.textContent = isHidden ? "Hide" : "Show";
        togglePasswordBtn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
    });
    forgotLink.addEventListener("click", (event) => {
        event.preventDefault();
        formMessage.className = "form-message";
        formMessage.textContent =
            "Please contact your EJDI Payroll administrator to reset your credentials.";
    });
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const role = roleSelect.value.trim();
        const username = usernameInput.value.trim();
        const password = passwordInput.value;
        if (!role || !username || !password) {
            formMessage.className = "form-message error";
            formMessage.textContent =
                "Invalid credentials or role. Please select your role and enter your ID and password to retry.";
            return;
        }
        try {
            sessionStorage.setItem("ejdi_role", role);
            sessionStorage.setItem("ejdi_user", username);
        }
        catch {
            // Ignore storage errors in restricted contexts
        }
        formMessage.className = "form-message";
        formMessage.textContent = `Verified (${role}). Entering EJDI Payroll System...`;
        window.setTimeout(() => {
            window.location.href = "../Dashboard/Landing_Page/Landing_Page.html";
        }, 350);
    });
})();
