import { expect, test } from "@playwright/test";
import { email, formSpec, text } from "@spectarum/ui";
import { FormError, openForm } from "../src/forms/index.js";
import { waitReady } from "../src/forms/locate.js";
import { ORIGIN, serve } from "./serve.js";

/** A form whose script shows errors in several ways, chosen by the field. */
const ERRORS = `
<form id="f" novalidate>
  <div class="field"><label for="aria">Aria</label><input id="aria" aria-describedby="aria-hint"><p id="aria-hint">A hint.</p><p class="error" id="aria-err" hidden></p></div>
  <div class="field"><label for="attr">Attr</label><input id="attr"><p data-spectarum-error="attr" hidden></p></div>
  <div class="v-input"><label for="vue">Vue</label><input id="vue"><div class="v-messages"><span class="msg"></span></div></div>
  <div class="v-input"><label for="other">Other</label><input id="other"><div class="v-messages"><span class="msg"></span></div></div>
  <label for="native">Native</label><input id="native" required>
  <button type="submit">Save</button>
</form>
<script>
  document.getElementById("f").addEventListener("submit", (event) => {
    event.preventDefault();
    const aria = document.getElementById("aria"), err = document.getElementById("aria-err");
    if (!aria.value) { aria.setAttribute("aria-invalid", "true"); aria.setAttribute("aria-errormessage", "aria-err"); err.hidden = false; err.textContent = "Aria is required"; }
    const attr = document.querySelector("[data-spectarum-error=attr]");
    if (!document.getElementById("attr").value) { attr.hidden = false; attr.textContent = "Attr is required"; }
    // Only "other" gets an error: "vue" must not pick it up.
    if (!document.getElementById("other").value) document.querySelectorAll(".msg")[1].textContent = "Field is required!";
    document.getElementById("native").reportValidity();
  });
</script>`;

test("reads each field's own error by ARIA, attribute, locate and native validity", async ({
  page,
}) => {
  await serve(page, { "/errors": ERRORS });
  const spec = formSpec({
    url: `${ORIGIN}/errors`,
    fields: {
      aria: text(),
      attr: text(),
      vue: text({ error: ".msg", container: ".v-input" }),
      other: text({ error: ".msg" }),
      native: text(),
    },
    submit: { name: "Save" },
  });
  const form = await openForm(page, spec);
  await form.fill({ aria: null, attr: null, vue: "ok", other: null, native: null });
  await form.submit();
  await expect(form.expectError("aria", "Aria is required")).resolves.toMatchObject({
    text: "Aria is required",
  });
  await expect(form.expectError("attr", /required/)).resolves.toMatchObject({
    text: "Attr is required",
  });
  await expect(form.expectError("other", "Field is required!")).resolves.toMatchObject({
    found: true,
  });
  await expect(form.expectError("native")).resolves.toMatchObject({ found: true });
  // The error under "other" is not "vue"'s: it is read from vue's own container only.
  expect((await form.errorOf("vue")).found).toBe(false);
  const failure = await form.expectError("vue", undefined, 300).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(FormError);
  expect((failure as Error).message).toBe(
    [
      'errors form › vue: expected an error after filling "ok". Rules tried:',
      '  - locator(".msg"): nothing',
    ].join("\n"),
  );
});

test("fails with what each rule found when the message is wrong", async ({ page }) => {
  await serve(page, { "/errors": ERRORS });
  const spec = formSpec({
    url: `${ORIGIN}/errors`,
    fields: { aria: text() },
    submit: { name: "Save" },
  });
  const form = await openForm(page, spec);
  await form.fill({ aria: null });
  await form.submit();
  await expect(form.expectError("aria", "Enter a value", 300)).rejects.toThrow(
    [
      'errors form › aria: expected an error "Enter a value" after filling null. Rules tried:',
      '  - locator("[data-spectarum-error=\\"aria\\"]"): nothing',
      '  - aria: found "Aria is required"',
      "  - native: nothing",
    ].join("\n"),
  );
});

const SAVE = `
<form id="f"><label for="email">Email</label><input id="email" type="email" required>
  <button>Add</button></form>
<p id="toast" class="toast-success" hidden></p>
<script>
  document.getElementById("f").addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await fetch("/api/users", { method: "POST", body: JSON.stringify({ email: document.getElementById("email").value }) });
    if (!response.ok) return;
    const toast = document.getElementById("toast"); toast.hidden = false; toast.textContent = "Added Successfully";
    history.pushState({}, "", "/staff?page=1");
  });
</script>`;

test("submits by the button's name and waits for every sign of success", async ({ page }) => {
  await serve(page, { "/new": SAVE }, { "POST /api/users": { status: 201 } });
  const spec = formSpec({
    url: `${ORIGIN}/new`,
    fields: { email: email() },
    submit: { name: "Add", timeout: 3000 },
    success: {
      text: "Added Successfully",
      element: ".v-snack__content, .toast-success, .alert-success",
      url: /\/staff(\?.*)?$/,
      response: { method: "POST", path: "/api/users", status: 201 },
      logic: "and",
      timeout: 3000,
    },
  });
  const form = await openForm(page, spec);
  await form.fill({ email: "alex@example.test" });
  await form.submit();
  await form.expectAccepted();
});

test("says which sign did not show, and accepts one sign with logic or", async ({ page }) => {
  await serve(page, { "/new": SAVE }, { "POST /api/users": { status: 201 } });
  const signs = { text: "Added Successfully", url: /\/dashboard$/, timeout: 500 } as const;
  const strict = formSpec({
    url: `${ORIGIN}/new`,
    fields: { email: email() },
    success: { ...signs, logic: "and" },
  });
  const form = await openForm(page, strict);
  await form.fill({ email: "alex@example.test" });
  await form.submit();
  const error = await form.expectAccepted().catch((e: unknown) => e);
  // Every sign is reported, the ones that showed too.
  expect((error as Error).message).toMatch(
    /^form: the form was not accepted; every sign of success must show:\n {2}✓ text "Added Successfully"\n {2}✗ URL \/\\\/dashboard\$\/: /,
  );
  expect((error as Error).message).toContain('Filled:\n  - email: "alex@example.test"');

  const loose = formSpec({
    url: `${ORIGIN}/new`,
    fields: { email: email() },
    success: { ...signs, logic: "or" },
  });
  const again = await openForm(page, loose);
  await again.fill({ email: "alex@example.test" });
  await again.submit();
  await again.expectAccepted();
});

test("submits by pressing a key, and fails when the API refuses", async ({ page }) => {
  await serve(page, { "/new": SAVE }, { "POST /api/users": { status: 422 } });
  const spec = formSpec({
    url: `${ORIGIN}/new`,
    fields: { email: email() },
    submit: { press: "Enter" },
    success: { response: { path: "/api/users" }, timeout: 1000 },
  });
  const form = await openForm(page, spec);
  await form.fill({ email: "alex@example.test" });
  await form.submit();
  await expect(form.expectAccepted()).rejects.toThrow("✗ a /api/users 2xx response:");
});

/** A form that leaves validation to the browser: its errors are the browser's, in its language. */
const NATIVE_ONLY = `
<form id="f">
  <label for="code">Code</label><input id="code" required pattern="[A-Z]{3}">
  <button>Save</button>
</form>`;

test("matches the browser's own error by its validity state, not its text", async ({ page }) => {
  await serve(page, { "/native": NATIVE_ONLY });
  const spec = formSpec({
    url: `${ORIGIN}/native`,
    fields: {
      code: text()
        .required()
        .pattern(/[A-Z]{3}/),
    },
    submit: { name: "Save" },
  });
  const form = await openForm(page, spec);
  await form.fill({ code: null });
  await form.submit();
  // Empty breaks required: the browser's valueMissing, whatever language its message is in.
  await expect(form.expectError("code")).resolves.toMatchObject({ found: true });
  // A pattern error was not what showed.
  const wrong = await form.expectError("code", undefined, 300, "pattern").catch((e: unknown) => e);
  expect((wrong as Error).message).toContain("(valueMissing)");
});

test("expects the spec's own message, so the browser's text does not pass for it", async ({
  page,
}) => {
  await serve(page, { "/native": NATIVE_ONLY });
  const spec = formSpec({
    url: `${ORIGIN}/native`,
    fields: {
      code: text()
        .required("Enter a code")
        .pattern(/[A-Z]{3}/),
    },
    submit: { name: "Save" },
  });
  const form = await openForm(page, spec);
  await form.fill({ code: null });
  await form.submit();
  await expect(form.expectError("code", undefined, 300)).rejects.toThrow(
    'expected an error "Enter a code" after filling null',
  );
});

/** A page that renders its form late, as an app does on its first load. */
const LATE = `
<div id="app"></div>
<script>
  setTimeout(() => {
    document.getElementById("app").innerHTML =
      '<h1>Users</h1><label for="n">Name</label><input id="n"><button>Save</button>';
  }, 400);
</script>`;

test("waits for the page to be ready before anything else, and says when it never is", async ({
  page,
}) => {
  await serve(page, { "/late": LATE });
  const fields = { name: text({ label: "Name" }) };
  const ready = formSpec({ url: `${ORIGIN}/late`, fields, ready: { role: "heading" } });
  await openForm(page, ready);
  expect(await page.getByRole("heading").isVisible()).toBe(true);

  const never = formSpec({ url: `${ORIGIN}/late`, fields, ready: "table tbody tr", timeout: 800 });
  const failure = await openForm(page, never).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(FormError);
  expect((failure as Error).message).toBe(
    'late form: the page was not ready within 800 ms: locator("table tbody tr") never showed.',
  );
});

test("takes a refused page as settled, so a denied user does not wait for ready", async ({
  page,
}) => {
  await serve(page, { "/refused": `<p role="alert">You don't have permission</p>` });
  await page.goto(`${ORIGIN}/refused`);
  const started = Date.now();
  await waitReady(page, [{ selector: "table tbody tr" }], "users table", 5000, {
    text: /permission/,
    element: [],
  });
  expect(Date.now() - started).toBeLessThan(2000);
});

/** A page that asks the API for its data late, and covers itself with a tour until dismissed. */
const FETCHES = `
<div id="tour" style="position:fixed;inset:0;background:#0008"><button>Got it</button></div>
<div id="app"></div>
<script>
  document.querySelector("#tour button").onclick = () => document.getElementById("tour").remove();
  setTimeout(async () => {
    const users = await (await fetch("/api/users")).json();
    document.getElementById("app").innerHTML =
      '<p id="count">' + users.length + ' users</p><label for="n">Name</label><input id="n">';
  }, 300);
</script>`;

test("waits for the request a page loads with, then runs afterLoad before the form", async ({
  page,
}) => {
  await serve(page, { "/fetches": FETCHES }, { "GET /api/users": { status: 200, body: [1, 2] } });
  const spec = formSpec({
    url: `${ORIGIN}/fetches`,
    fields: { name: text({ label: "Name" }) },
    readyResponse: "/api/users",
  });
  const form = await openForm(page, spec, {
    afterLoad: (loaded) => loaded.getByRole("button", { name: "Got it" }).click(),
  });
  expect(await page.locator("#count").count()).toBe(1);
  // The tour is gone, so the field takes a click.
  await form.fill({ name: "Ada" });
  await expect(page.getByLabel("Name")).toHaveValue("Ada");

  const never = formSpec({
    url: `${ORIGIN}/fetches`,
    fields: { name: text({ label: "Name" }) },
    readyResponse: { method: "GET", path: "/api/roles" },
    timeout: 800,
  });
  const failure = await openForm(page, never).catch((e: unknown) => e);
  expect((failure as Error).message).toBe(
    "fetches form: the page did not send GET /api/roles within 800 ms.",
  );
});
