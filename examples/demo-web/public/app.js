// Shared by every page: the API token, requests, errors on fields, and the category combobox.

const TOKEN = "spectarum-demo-token";

/** The API token, or a redirect to the login page. */
export function requireLogin() {
  const token = sessionStorage.getItem(TOKEN);
  if (!token) location.assign(`/app/login?next=${encodeURIComponent(location.pathname)}`);
  return token;
}

export function saveToken(token) {
  sessionStorage.setItem(TOKEN, token);
}

/** Calls the demo API. JSON bodies are sent as JSON, a FormData as multipart. */
export async function api(method, path, body) {
  const headers = { accept: "application/json" };
  const token = sessionStorage.getItem(TOKEN);
  if (token) headers.authorization = `Bearer ${token}`;
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`/api/v1${path}`, { method, headers, body: payload });
  if (response.status === 401 && token) {
    sessionStorage.removeItem(TOKEN);
    requireLogin();
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

/**
 * Shows errors under fields. Each field is a `.field[data-name]` holding its control
 * (`[data-control]`) and its `.error` element. With `aria`, the control gets `aria-invalid` and
 * `aria-errormessage`; without, the error is only shown (pages that use data-spectarum-error).
 */
export function fieldErrors(form, { aria }) {
  const box = (name) => form.querySelector(`.field[data-name="${name}"]`);
  const clear = (field) => {
    const control = field.querySelector("[data-control]");
    const error = field.querySelector(".error");
    field.classList.remove("has-error");
    error.hidden = true;
    error.textContent = "";
    control.removeAttribute("aria-invalid");
    control.removeAttribute("aria-errormessage");
  };
  return {
    /** Returns false when the form has no such field. */
    show(name, message) {
      const field = box(name);
      if (!field) return false;
      const control = field.querySelector("[data-control]");
      const error = field.querySelector(".error");
      error.textContent = message;
      error.hidden = false;
      field.classList.add("has-error");
      if (aria) {
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-errormessage", error.id);
      }
      return true;
    },
    clear(name) {
      const field = box(name);
      if (field) clear(field);
    },
    clearAll() {
      for (const field of form.querySelectorAll(".field")) clear(field);
    },
  };
}

/**
 * Puts a DRF error body (`{ "name": ["This field is required."] }`) on the form's fields.
 * `names` maps API fields to field names (`{ category_id: "category" }`). What fits no field
 * goes to the form's alert.
 */
export function showServerErrors(errors, body, alert, names = {}) {
  const rest = [];
  for (const [key, messages] of Object.entries(body ?? {})) {
    const message = Array.isArray(messages) ? messages.join(" ") : String(messages);
    if (key === "code") continue;
    if (!errors.show(names[key] ?? key, message)) rest.push(message);
  }
  if (rest.length > 0) {
    alert.textContent = rest.join(" ");
    alert.hidden = false;
  }
}

/**
 * A select-only combobox following the WAI-ARIA combobox pattern: a `role="combobox"` element
 * that controls a `role="listbox"` of `role="option"` items. Click or Alt+Down opens it, arrows
 * move, Enter or Space picks, Escape closes.
 */
export function combobox(element, placeholder) {
  const listbox = document.getElementById(element.getAttribute("aria-controls"));
  let options = [];
  let active = -1;
  let selected;

  const render = () => {
    listbox.replaceChildren(
      ...options.map((option, index) => {
        const item = document.createElement("div");
        item.id = `${listbox.id}-${index}`;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(option.value === selected?.value));
        item.textContent = option.label;
        item.classList.toggle("active", index === active);
        item.addEventListener("mousedown", (event) => event.preventDefault());
        item.addEventListener("click", () => choose(index));
        return item;
      }),
    );
    if (active >= 0) element.setAttribute("aria-activedescendant", `${listbox.id}-${active}`);
    else element.removeAttribute("aria-activedescendant");
  };
  const open = () => {
    active = Math.max(
      0,
      options.findIndex((option) => option.value === selected?.value),
    );
    listbox.hidden = false;
    element.setAttribute("aria-expanded", "true");
    render();
  };
  const close = () => {
    listbox.hidden = true;
    element.setAttribute("aria-expanded", "false");
    active = -1;
    render();
  };
  const choose = (index) => {
    selected = options[index];
    element.textContent = selected.label;
    element.dispatchEvent(new Event("change", { bubbles: true }));
    close();
  };

  element.addEventListener("click", () => (listbox.hidden ? open() : close()));
  element.addEventListener("blur", close);
  element.addEventListener("keydown", (event) => {
    const isOpen = !listbox.hidden;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) open();
      else active = Math.min(active + 1, options.length - 1);
      render();
    } else if (event.key === "ArrowUp" && isOpen) {
      event.preventDefault();
      active = Math.max(active - 1, 0);
      render();
    } else if ((event.key === "Enter" || event.key === " ") && isOpen && active >= 0) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open();
    } else if (event.key === "Escape" && isOpen) {
      close();
    }
  });

  return {
    setOptions(next) {
      options = next;
      render();
    },
    get value() {
      return selected?.value;
    },
    /** Shows the option with this value as chosen, as when editing a record. */
    select(value) {
      const index = options.findIndex((option) => option.value === value);
      if (index >= 0) {
        selected = options[index];
        element.textContent = selected.label;
        render();
      }
    },
    reset() {
      selected = undefined;
      element.textContent = placeholder;
      close();
    },
  };
}
