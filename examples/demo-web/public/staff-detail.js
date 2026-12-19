import { api, requireLogin } from "./app.js";

// The detail page of one staff member, read from the API's detail response.

requireLogin();
await show();

async function show() {
  const id = location.pathname.split("/").pop();
  const response = await api("GET", `/staff/${id}`);
  if (!response.ok) {
    const denied = document.getElementById("denied");
    denied.textContent =
      response.status === 403
        ? "You do not have permission to view staff."
        : "This staff member does not exist.";
    denied.hidden = false;
    return;
  }
  const member = response.data.data;
  document.getElementById("title").textContent = member.name;
  const values = {
    name: member.name,
    email: member.email,
    role: member.role?.name ?? "—",
    status: member.status === "active" ? "Active" : "Suspended",
    created: member.created_at.slice(0, 10),
  };
  for (const [key, value] of Object.entries(values)) {
    document.querySelector(`[data-value="${key}"]`).textContent = value;
  }
  document.getElementById("member").hidden = false;
}
