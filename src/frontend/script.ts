
const getStartedButton = document.querySelector<HTMLAnchorElement>(
  ".btn-primary"
);

const statusText = document.querySelector<HTMLSpanElement>(".status-pill");

getStartedButton?.addEventListener("click", () => {
  console.log("Welcome to the EJDI Payroll System!");
});

if (statusText) {
  statusText.textContent = "System Ready";
}
