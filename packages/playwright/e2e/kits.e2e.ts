import { expect, test } from "@playwright/test";
import { checkbox, formSpec, multiselect, radio, select, text } from "@spectarum/ui";
import { openForm } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

/**
 * A form marked up as shadcn/ui on Base UI renders it: each checkbox and radio is a role element
 * with a hidden native input beside it that holds the value and `required`, the label points at
 * the hidden input, an error is a `role="alert"` beside the control that nothing links to, and the
 * select's options carry no value.
 */
const KIT = `
<style>[role="radio"], [role="checkbox"] { display: inline-block; width: 16px; height: 16px; border: 1px solid; }</style>
<form id="f">
  <div data-slot="field">
    <label for="name">Name</label>
    <input id="name" name="name">
  </div>
  <fieldset>
    <legend>Plan</legend>
    <div role="radiogroup">
      <div><span role="radio" tabindex="0" aria-checked="false" aria-labelledby="plan-free-label"></span><input id="plan-free" type="radio" name="plan" value="free" aria-hidden="true" tabindex="-1" required style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)"><label for="plan-free" id="plan-free-label">Free</label></div>
      <div><span role="radio" tabindex="0" aria-checked="false" aria-labelledby="plan-team-label"></span><input id="plan-team" type="radio" name="plan" value="team" aria-hidden="true" tabindex="-1" required style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)"><label for="plan-team" id="plan-team-label">Team</label></div>
    </div>
  </fieldset>
  <div data-slot="field">
    <label for="status">Status</label>
    <button type="button" id="status" role="combobox" aria-expanded="false" aria-controls="status-list">All</button>
    <input name="status" aria-hidden="true" tabindex="-1" value="" style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)">
    <div id="status-list" role="listbox" hidden>
      <div role="option" id="base-ui-1" data-v="">All</div>
      <div role="option" id="base-ui-2" data-v="active">Active</div>
      <div role="option" id="base-ui-3" data-v="suspended">Suspended</div>
    </div>
  </div>
  <div data-slot="field">
    <label for="topics">Topics</label>
    <button type="button" id="topics" role="combobox" aria-expanded="false" aria-controls="topics-list">Choose topics</button>
    <div id="topics-list" role="listbox" aria-multiselectable="true" hidden>
      <div role="option" aria-selected="false">API testing</div>
      <div role="option" aria-selected="false">Web forms</div>
    </div>
  </div>
  <div data-slot="field">
    <span role="checkbox" tabindex="0" aria-checked="false" aria-labelledby="terms-label"></span><input id="terms" type="checkbox" name="terms" aria-hidden="true" tabindex="-1" required style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)"><label for="terms" id="terms-label">I accept the terms</label>
  </div>
  <button type="submit">Save</button>
</form>
<p id="sent" role="status"></p>
<script>
  const form = document.getElementById("f");
  // Each role element drives the hidden input beside it, as Base UI does.
  for (const item of document.querySelectorAll('[role="radio"], [role="checkbox"]')) {
    item.addEventListener("click", () => {
      const input = item.nextElementSibling;
      if (item.getAttribute("role") === "radio") {
        for (const other of document.querySelectorAll('[role="radio"]')) other.setAttribute("aria-checked", "false");
        item.setAttribute("aria-checked", "true");
        input.checked = true;
      } else {
        input.checked = !input.checked;
        item.setAttribute("aria-checked", String(input.checked));
      }
    });
  }
  const status = document.getElementById("status"), list = document.getElementById("status-list");
  status.addEventListener("click", () => { list.hidden = !list.hidden; status.setAttribute("aria-expanded", String(!list.hidden)); });
  for (const option of list.children) {
    option.addEventListener("click", () => {
      status.textContent = option.textContent;
      status.nextElementSibling.value = option.dataset.v;
      list.hidden = true;
      status.setAttribute("aria-expanded", "false");
    });
  }
  // The multiselect stays open after a choice, with an overlay over the page until Escape.
  const topics = document.getElementById("topics"), topicList = document.getElementById("topics-list");
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;z-index:1";
  topicList.style.cssText = "position:relative;z-index:2;background:white";
  const close = () => { topicList.hidden = true; overlay.remove(); topics.setAttribute("aria-expanded", "false"); };
  topics.addEventListener("click", () => { topicList.hidden = false; document.body.append(overlay); topics.setAttribute("aria-expanded", "true"); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
  for (const option of topicList.children) {
    option.addEventListener("click", () => {
      option.setAttribute("aria-selected", String(option.getAttribute("aria-selected") !== "true"));
      topics.textContent = [...topicList.children].filter((o) => o.getAttribute("aria-selected") === "true").map((o) => o.textContent).join(", ");
    });
  }
  // Name is checked by the page: aria-invalid on the input, the message in an alert beside it.
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = document.getElementById("name");
    name.parentElement.querySelector('[role="alert"]')?.remove();
    name.removeAttribute("aria-invalid");
    if (!name.value) {
      name.setAttribute("aria-invalid", "true");
      const alert = document.createElement("div");
      alert.setAttribute("role", "alert");
      alert.textContent = "Name is required.";
      name.after(alert);
      return;
    }
    document.getElementById("sent").textContent = JSON.stringify(Object.fromEntries(new FormData(form)));
  });
</script>`;

const spec = formSpec({
  url: `${ORIGIN}/kit`,
  fields: {
    name: text(),
    plan: radio().required().options(["Free", "Team"]),
    status: select(),
    topics: multiselect(),
    terms: checkbox({ label: "I accept the terms" }).required(),
  },
  submit: { name: "Save" },
});

test("fills a library's role elements, not the hidden inputs beside them", async ({ page }) => {
  await serve(page, { "/kit": KIT });
  const form = await openForm(page, spec);
  await form.fill({
    name: "Ada",
    plan: { value: "team" },
    status: { value: "active" },
    topics: ["Web forms", "API testing"],
    terms: true,
  });
  await expect(page.getByRole("combobox", { name: "Topics" })).toHaveText("API testing, Web forms");
  await form.submit();
  await expect(page.getByRole("status")).toHaveText(
    JSON.stringify({ name: "Ada", plan: "team", status: "active", terms: "on" }),
  );
});

test("picks a radio by its label", async ({ page }) => {
  await serve(page, { "/kit": KIT });
  const form = await openForm(page, spec);
  await form.fill({ name: "Ada", plan: "Free", status: "Suspended", topics: [], terms: true });
  await expect(page.getByRole("radio", { name: "Free" })).toHaveAttribute("aria-checked", "true");
});

test("reads an alert beside an invalid control that nothing links to", async ({ page }) => {
  await serve(page, { "/kit": KIT });
  const form = await openForm(page, spec);
  await form.fill({ name: null, plan: "Free", status: "Active", topics: [], terms: true });
  await form.submit();
  await expect(form.expectError("name", "Name is required.")).resolves.toMatchObject({
    text: "Name is required.",
  });
});

test("reads the native validity of the hidden input beside a role element", async ({ page }) => {
  await serve(page, { "/kit": KIT });
  const form = await openForm(page, spec);
  await form.fill({ name: "Ada", plan: "Free", status: "Active", topics: [], terms: false });
  await form.submit();
  const report = await form.expectError("terms");
  expect(report.readings).toContainEqual(
    expect.objectContaining({ rule: "native", found: true, validity: ["valueMissing"] }),
  );
});

/**
 * More of what a kit renders: a checkbox group (role elements, each labelled by a `<label for>`
 * that points at it), a slider labelled on its root and on its thumb's input, and a combobox
 * that shows no options until you type, then searches a moment later.
 */
const KIT_MORE = `
<style>[role="checkbox"] { display: inline-block; width: 16px; height: 16px; border: 1px solid; }</style>
<form id="f">
  <fieldset>
    <legend id="channels-legend">Sales channels</legend>
    <div role="group" aria-labelledby="channels-legend">
      <div><span role="checkbox" id="ch-web" tabindex="0" aria-checked="true"></span><input type="checkbox" name="channels" value="web" checked aria-hidden="true" tabindex="-1" style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)"><label for="ch-web">Web shop</label></div>
      <div><span role="checkbox" id="ch-store" tabindex="0" aria-checked="false"></span><input type="checkbox" name="channels" value="store" aria-hidden="true" tabindex="-1" style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)"><label for="ch-store">Retail store</label></div>
      <div><span role="checkbox" id="ch-market" tabindex="0" aria-checked="false"></span><input type="checkbox" name="channels" value="marketplace" aria-hidden="true" tabindex="-1" style="position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)"><label for="ch-market">Marketplace</label></div>
    </div>
  </fieldset>
  <fieldset>
    <legend>Days</legend>
    <label><input type="checkbox" name="days" value="mon"> Monday</label>
    <label><input type="checkbox" name="days" value="tue" checked> Tuesday</label>
  </fieldset>
  <span id="discount-label">Discount</span>
  <div role="group" aria-labelledby="discount-label">
    <input type="range" name="discount" aria-label="Discount" min="0" max="90" step="5" value="0">
  </div>
  <label for="customer">Customer</label>
  <input id="customer" role="combobox" aria-expanded="false" aria-controls="customer-list" autocomplete="off">
  <input type="hidden" name="customer">
  <div id="customer-list" role="listbox" hidden></div>
  <button type="submit">Save</button>
</form>
<p id="sent" role="status"></p>
<script>
  const form = document.getElementById("f");
  for (const item of document.querySelectorAll('[role="checkbox"]')) {
    item.addEventListener("click", () => {
      const input = item.nextElementSibling;
      input.checked = !input.checked;
      item.setAttribute("aria-checked", String(input.checked));
    });
  }
  const customers = ["Lena Fischer", "Omar Haddad", "Grace Kim"];
  const box = document.getElementById("customer"), list = document.getElementById("customer-list");
  box.addEventListener("click", () => { list.hidden = false; box.setAttribute("aria-expanded", "true"); });
  let timer;
  box.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const found = customers.filter((name) => name.toLowerCase().includes(box.value.toLowerCase()));
      // Each option shows the customer's email after the name.
      list.innerHTML = found
        .map((name) => '<div role="option">' + name + '<small>' + name.split(" ")[0].toLowerCase() + '@example.com</small></div>')
        .join("");
      for (const option of list.children) {
        option.addEventListener("click", () => {
          box.value = option.firstChild.textContent;
          box.nextElementSibling.value = option.firstChild.textContent;
          list.hidden = true;
          box.setAttribute("aria-expanded", "false");
        });
      }
    }, 200);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    document.getElementById("sent").textContent = JSON.stringify({
      channels: data.getAll("channels"),
      days: data.getAll("days"),
      discount: data.get("discount"),
      customer: data.get("customer"),
    });
  });
</script>`;

const more = formSpec({
  url: `${ORIGIN}/kit-more`,
  fields: {
    channels: multiselect({ label: "Sales channels" }),
    days: multiselect(),
    discount: text(),
    customer: select(),
  },
  submit: { name: "Save" },
});

test("ticks a checkbox group's options and clears the rest", async ({ page }) => {
  await serve(page, { "/kit-more": KIT_MORE });
  const form = await openForm(page, more);
  await form.fill({
    channels: ["Marketplace", "Retail store"],
    days: [{ value: "mon" }],
    discount: "25",
    customer: "Grace Kim",
  });
  await form.submit();
  await expect(page.getByRole("status")).toHaveText(
    JSON.stringify({
      channels: ["store", "marketplace"],
      days: ["mon"],
      discount: "25",
      customer: "Grace Kim",
    }),
  );
  await form.fill({ channels: null, days: null, discount: "0", customer: "Omar Haddad" });
  await form.submit();
  await expect(page.getByRole("status")).toHaveText(
    JSON.stringify({ channels: [], days: [], discount: "0", customer: "Omar Haddad" }),
  );
});

test("says to name an option by its label when a searching combobox shows none", async ({
  page,
}) => {
  await serve(page, { "/kit-more": KIT_MORE });
  const form = await openForm(page, more);
  await expect(
    form.fill({ channels: [], days: [], discount: "0", customer: { index: 0 } }),
  ).rejects.toThrow(
    "customer: the list opened with no options. If it searches as you type, name the option by its label",
  );
});

test("names the missing option of a select you cannot type into", async ({ page }) => {
  await serve(page, { "/kit": KIT });
  const form = await openForm(page, spec);
  await expect(form.fill({ status: "Archived" })).rejects.toThrow(
    'status: no option "Archived" (options: All, Active, Suspended).',
  );
});
