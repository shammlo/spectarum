import { expect, test } from "@playwright/test";
import type { HttpClient } from "@spectarum/core";
import { formSpec, radio, select, text } from "@spectarum/ui";
import { FormError, openForm, signIn } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

/**
 * An edit page: it opens with the item's values, a plan chosen and a category picked in a
 * combobox that has no empty option, and saves with PATCH. It shows the token the browser holds.
 */
const EDIT = `
<form id="f">
  <label for="name">Name</label><input id="name" value="Lamp">
  <fieldset><legend>Plan</legend>
    <label><input type="radio" name="plan" value="free" checked> Free</label>
    <label><input type="radio" name="plan" value="team"> Team</label>
  </fieldset>
  <span id="cat-label">Category</span>
  <div id="cat" role="combobox" tabindex="0" aria-labelledby="cat-label" aria-expanded="false" aria-controls="cat-list">Books</div>
  <div id="cat-list" role="listbox" hidden>
    <div role="option" aria-selected="true">Books</div><div role="option" aria-selected="false">Tools</div>
  </div>
  <button type="submit">Save</button>
</form>
<p id="done" role="status"></p>
<p id="token"></p>
<script>
  document.getElementById("token").textContent = sessionStorage.getItem("token") ?? document.cookie;
  const cat = document.getElementById("cat"), list = document.getElementById("cat-list");
  cat.addEventListener("click", () => { list.hidden = false; cat.setAttribute("aria-expanded", "true"); });
  for (const option of list.children) option.addEventListener("click", () => {
    for (const o of list.children) o.setAttribute("aria-selected", String(o === option));
    cat.textContent = option.textContent; list.hidden = true; cat.setAttribute("aria-expanded", "false");
  });
  const id = location.pathname.split("/")[2];
  document.getElementById("f").addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await fetch("/api/items/" + id, { method: "PATCH", body: "{}" });
    if (response.ok) document.getElementById("done").textContent = "Saved.";
  });
</script>`;

const API = { "PATCH /api/items/5": { status: 200, body: { data: { id: 5 } } } };

const editForm = formSpec({
  name: "item edit form",
  url: `${ORIGIN}/items/:id/edit`,
  fields: { name: text(), plan: radio(), category: select() },
  submit: { name: "Save" },
});

test("opens an edit page by its params, and takes the request it sends as success", async ({
  page,
}) => {
  await serve(page, { "/items/5/edit": EDIT }, API);
  const form = await openForm(page, editForm, {
    params: { id: 5 },
    response: { method: ["PUT", "PATCH"], path: "/api/items/:id" },
    values: { name: "Desk lamp", plan: "Team", category: "Tools" },
  });
  expect(page.url()).toBe(`${ORIGIN}/items/5/edit`);
  await form.fill({ category: "Books" });
  await expect(page.getByLabel("Name")).toHaveValue("Desk lamp");
  await form.submit();
  await form.expectAccepted();
  expect(form.responses.map((r) => `${r.request().method()} ${new URL(r.url()).pathname}`)).toEqual(
    ["PATCH /api/items/5"],
  );

  await expect(openForm(page, editForm)).rejects.toThrow(
    `item edit form: its url ${ORIGIN}/items/:id/edit needs :id; pass params: { id: … } to openForm.`,
  );
});

test("says a choice the page opens with cannot be left empty", async ({ page }) => {
  await serve(page, { "/items/5/edit": EDIT }, API);
  const form = await openForm(page, editForm, { params: { id: 5 } });
  await expect(form.fill({ plan: null })).rejects.toThrow(
    "plan: cannot leave it empty: a radio is checked, and a radio group cannot be unchecked. A form that opens with a choice (an edit form) cannot test it missing; skip that case.",
  );
  await expect(form.fill({ plan: null })).rejects.toBeInstanceOf(FormError);
  await expect(form.fill({ plan: "Free", category: null })).rejects.toThrow(
    'category: cannot leave it empty: "Books" is chosen and the list has no empty option.',
  );
});

/** An auth strategy that signs in to the API and sends a bearer token. */
const http = {
  platform: { name: "admin", baseUrl: ORIGIN },
  authHeaders: async () => ({ authorization: "Bearer t0ken" }),
} as unknown as HttpClient;

test("signs the browser in with the API's token, in storage or a cookie", async ({ page }) => {
  await serve(page, { "/items/5/edit": EDIT }, API);
  await signIn(page, http, { storage: "sessionStorage", key: "token" });
  await page.goto(`${ORIGIN}/items/5/edit`);
  await expect(page.locator("#token")).toHaveText("t0ken");

  const other = await page.context().newPage();
  await serve(other, { "/items/5/edit": EDIT }, API);
  await signIn(other, http, { cookie: "session", value: (headers) => `${headers.authorization}!` });
  await other.goto(`${ORIGIN}/items/5/edit`);
  await expect(other.locator("#token")).toHaveText("session=Bearer t0ken!");

  const basic = {
    ...http,
    authHeaders: async () => ({ "x-api-key": "k" }),
  } as unknown as HttpClient;
  await expect(signIn(page, basic, { storage: "localStorage", key: "token" })).rejects.toThrow(
    "signIn: the admin platform's auth sends x-api-key, not an Authorization header; give the session a value(headers) that returns what the app stores.",
  );
});

test("keeps the token from every other site the page opens or frames", async ({ page }) => {
  const READS = `<p id="token"></p><script>document.querySelector("#token").textContent = sessionStorage.getItem("token") ?? "none";</script>`;
  await serve(page, { "/app": `<iframe src="http://other.test/frame"></iframe>${READS}` });
  await page.route("http://other.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: READS }),
  );
  await signIn(page, http, { storage: "sessionStorage", key: "token" });
  await page.goto(`${ORIGIN}/app`);
  await expect(page.locator("#token")).toHaveText("t0ken");
  await expect(page.frameLocator("iframe").locator("#token")).toHaveText("none");
  await page.goto("http://other.test/page");
  await expect(page.locator("#token")).toHaveText("none");

  // An app on another origin than its API names it.
  const app = await page.context().newPage();
  await app.route("http://other.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: READS }),
  );
  await signIn(app, http, { storage: "sessionStorage", key: "token", origin: "http://other.test" });
  await app.goto("http://other.test/app");
  await expect(app.locator("#token")).toHaveText("t0ken");
  await expect(
    signIn(app, http, { storage: "sessionStorage", key: "token", origin: "other.test" }),
  ).rejects.toThrow('signIn: origin "other.test" is not a URL with an origin.');
});
