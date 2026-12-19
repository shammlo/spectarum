import { api, saveToken } from "./app.js";

const form = document.getElementById("login");
const alert = form.querySelector(".alert");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  alert.hidden = true;
  const response = await api("POST", "/auth/login", {
    email: form.elements.email.value,
    password: form.elements.password.value,
  });
  if (!response.ok) {
    alert.textContent = response.data?.detail ?? "Sign in failed.";
    alert.hidden = false;
    return;
  }
  saveToken(response.data.access_token);
  const next = new URLSearchParams(location.search).get("next");
  // Only paths inside the app, never another site.
  location.assign(next?.startsWith("/app/") ? next : "/app/products/new");
});
