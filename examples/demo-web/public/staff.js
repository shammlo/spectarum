import { api, fieldErrors, requireLogin, showServerErrors } from "./app.js";

// The staff page: a data table (search, filters, sort headers, pages), an add and edit dialog,
// delete with a confirm dialog, toasts, and buttons shown only with the permission they need.

const PAGE_SIZE = 5;
const $ = (id) => document.getElementById(id);

const state = { search: "", status: "", roleId: "", ordering: "id", page: 1, totalPages: 1 };
let can = new Set();
let roles = new Map();
let editing = null;
let deleting = null;

requireLogin();
await start();

async function start() {
  const me = await api("GET", "/auth/me");
  can = new Set(me.data?.data?.permissions ?? []);
  if (!can.has("staff.view")) {
    $("denied").hidden = false;
    return;
  }
  $("page").hidden = false;
  $("add").hidden = !can.has("staff.add");
  if (can.has("roles.view")) await loadRoles();
  bind();
  // A real API takes a moment: the table (headers too) shows only once its rows arrive, so
  // tests must not read it straight after the page loads.
  await new Promise((resolve) => setTimeout(resolve, 400));
  await load();
}

async function loadRoles() {
  const response = await api("GET", "/roles?page_size=100");
  roles = new Map((response.data?.data ?? []).map((role) => [role.id, role.name]));
  for (const select of [$("role-filter"), $("role")]) {
    for (const [id, name] of roles) select.append(new Option(name, String(id)));
  }
}

function bind() {
  let typing;
  $("search").addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => change({ search: $("search").value.trim() }), 250);
  });
  $("status-filter").addEventListener("change", () => change({ status: $("status-filter").value }));
  $("role-filter").addEventListener("change", () => change({ roleId: $("role-filter").value }));
  for (const header of document.querySelectorAll("th[data-sort]")) {
    header.querySelector("button").addEventListener("click", () => sortBy(header));
  }
  $("previous").addEventListener("click", () => change({ page: state.page - 1 }, false));
  $("next").addEventListener("click", () => change({ page: state.page + 1 }, false));
  $("add").addEventListener("click", () => openEditor(null));
  $("cancel-edit").addEventListener("click", () => $("editor").close());
  $("member").addEventListener("submit", save);
  $("cancel-delete").addEventListener("click", () => $("confirm").close());
  $("confirm-delete").addEventListener("click", remove);
}

function change(next, firstPage = true) {
  Object.assign(state, next, firstPage ? { page: 1 } : {});
  return load();
}

/** A header's first click sorts up, the next down, and so on. */
function sortBy(header) {
  const field = header.dataset.sort;
  const up = state.ordering !== field;
  for (const other of document.querySelectorAll("th[data-sort]")) {
    other.setAttribute("aria-sort", "none");
  }
  header.setAttribute("aria-sort", up ? "ascending" : "descending");
  void change({ ordering: up ? field : `-${field}` });
}

async function load() {
  const query = new URLSearchParams({
    page: String(state.page),
    page_size: String(PAGE_SIZE),
    ordering: state.ordering,
  });
  if (state.search) query.set("search", state.search);
  if (state.status) query.set("status", state.status);
  if (state.roleId) query.set("role_id", state.roleId);
  const response = await api("GET", `/staff?${query}`);
  const rows = response.data?.data ?? [];
  const meta = response.data?.meta ?? { page: 1, total_pages: 1 };
  state.totalPages = meta.total_pages;
  $("rows").replaceChildren(...rows.map(row));
  $("table").hidden = false;
  $("empty").hidden = rows.length > 0;
  $("page-info").textContent = `Page ${meta.page} of ${meta.total_pages}`;
  $("previous").disabled = meta.page <= 1;
  $("next").disabled = meta.page >= meta.total_pages;
}

function row(member) {
  const tr = document.createElement("tr");
  const link = document.createElement("a");
  link.href = `/app/staff/${member.id}`;
  link.textContent = member.name;
  const cells = [
    link,
    member.email,
    roles.get(member.role_id) ?? "—",
    member.status === "active" ? "Active" : "Suspended",
    member.created_at.slice(0, 10),
  ];
  for (const value of cells) {
    const td = document.createElement("td");
    td.append(value);
    tr.append(td);
  }
  const actions = document.createElement("td");
  if (can.has("staff.change")) actions.append(button("Edit", () => openEditor(member)));
  if (can.has("staff.delete")) actions.append(button("Delete", () => confirmDelete(member)));
  tr.append(actions);
  return tr;
}

function button(text, onClick) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  element.addEventListener("click", onClick);
  return element;
}

function openEditor(member) {
  editing = member;
  const form = $("member");
  fieldErrors(form, { aria: true }).clearAll();
  form.querySelector(".alert").hidden = true;
  $("editor-title").textContent = member ? "Edit staff member" : "Add staff member";
  $("name").value = member?.name ?? "";
  $("email").value = member?.email ?? "";
  $("role").value = member ? String(member.role_id) : "";
  // A password is set when adding; changing it later is an action of its own.
  form.querySelector('[data-name="password"]').hidden = member !== null;
  $("password").value = "";
  $("editor").showModal();
}

async function save(event) {
  event.preventDefault();
  const form = $("member");
  const errors = fieldErrors(form, { aria: true });
  const alert = form.querySelector(".alert");
  errors.clearAll();
  alert.hidden = true;
  const body = {
    name: $("name").value.trim(),
    email: $("email").value.trim(),
    role_id: $("role").value === "" ? null : Number($("role").value),
  };
  if (!editing) body.password = $("password").value;
  const problems = [
    [!body.name, "name", "Enter a name."],
    [!body.email, "email", "Enter an email address."],
    [body.role_id === null, "role", "Choose a role."],
    [!editing && body.password.length < 8, "password", "Use at least 8 characters."],
  ].filter(([broken]) => broken);
  for (const [, field, message] of problems) errors.show(field, message);
  if (problems.length > 0) return;
  const response = editing
    ? await api("PUT", `/staff/${editing.id}`, body)
    : await api("POST", "/staff", body);
  if (!response.ok) {
    showServerErrors(errors, response.data, alert, { role_id: "role" });
    return;
  }
  $("editor").close();
  toast(editing ? "Staff member updated." : "Staff member added.");
  await load();
}

function confirmDelete(member) {
  deleting = member;
  $("confirm-text").textContent = `Delete ${member.name}? This cannot be undone.`;
  $("confirm").showModal();
}

async function remove() {
  const member = deleting;
  $("confirm").close();
  const response = await api("DELETE", `/staff/${member.id}`);
  toast(response.ok ? "Staff member deleted." : "Could not delete the staff member.");
  await load();
}

function toast(text) {
  const element = $("toast");
  element.textContent = text;
  element.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    element.hidden = true;
  }, 4000);
}
