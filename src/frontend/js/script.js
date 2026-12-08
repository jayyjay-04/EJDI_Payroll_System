"use strict";
const getStartedButton = document.querySelector(".btn-primary");
const statusText = document.querySelector(".status-pill");
getStartedButton?.addEventListener("click", () => {
    console.log("Welcome to the EJDI Payroll System!");
});
if (statusText) {
    statusText.textContent = "System Ready";
}
