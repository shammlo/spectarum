const form = document.getElementById("signup");
const company = document.getElementById("company");
const companyField = document.getElementById("company-field");

// Company is asked for, and required, only on the Team plan.
for (const radio of form.elements.plan) {
  radio.addEventListener("change", () => {
    const team = form.elements.plan.value === "team";
    companyField.hidden = !team;
    company.disabled = !team;
  });
}

const newsletter = document.getElementById("newsletter");
newsletter.addEventListener("click", () => {
  const on = newsletter.getAttribute("aria-checked") !== "true";
  newsletter.setAttribute("aria-checked", String(on));
});

// The browser has already checked every constraint when submit fires.
form.addEventListener("submit", (event) => {
  event.preventDefault();
  sessionStorage.setItem("spectarum-demo-signup", form.elements.email.value);
  location.assign("/app/welcome");
});
