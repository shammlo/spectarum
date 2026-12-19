import { expect, test } from "@playwright/test";
import { makeFile } from "@spectarum/data";
import {
  checkbox,
  color,
  date,
  email,
  file,
  formSpec,
  multiselect,
  number,
  password,
  radio,
  select,
  text,
  textarea,
  time,
  toggle,
} from "@spectarum/ui";
import { FormError, openForm } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

const NATIVE = `
<form>
  <label for="name">Name *</label><input id="name">
  <label for="email">Email</label><input id="email" type="email">
  <label for="age">Age</label><input id="age" type="number">
  <label for="bio">Bio</label><textarea id="bio"></textarea>
  <label for="start">Start</label><input id="start" type="date">
  <label for="opens">Opens</label><input id="opens" type="time">
  <label for="tint">Tint</label><input id="tint" type="color">
  <label><input id="terms" type="checkbox"> Terms</label>
  <label for="city">City</label>
  <select id="city">
    <option value="">Choose…</option>
    <optgroup label="Iraq"><option value="bgw">Baghdad</option><option value="ebl">Erbil</option></optgroup>
    <optgroup label="Germany"><option value="ber">Berlin</option></optgroup>
  </select>
  <label for="topics">Topics</label>
  <select id="topics" multiple><option value="api">API</option><option value="ui">UI</option><option value="mobile">Mobile</option></select>
  <fieldset><legend>Plan</legend>
    <label><input type="radio" name="plan" value="free"> Free</label>
    <label><input type="radio" name="plan" value="team"> Team</label>
  </fieldset>
  <label for="docs">Docs</label><input id="docs" type="file" multiple>
  <button id="news" type="button" role="switch" aria-checked="false" aria-label="News"
    onclick="this.setAttribute('aria-checked', String(this.getAttribute('aria-checked') !== 'true'))"></button>
</form>`;

const values = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const $ = (id: string) => document.getElementById(id) as HTMLInputElement & HTMLSelectElement;
    return {
      name: $("name").value,
      email: $("email").value,
      age: $("age").value,
      bio: $("bio").value,
      start: $("start").value,
      opens: $("opens").value,
      tint: $("tint").value,
      terms: $("terms").checked,
      city: $("city").value,
      topics: [...$("topics").selectedOptions].map((o) => o.value),
      plan: (document.querySelector("input[name=plan]:checked") as HTMLInputElement | null)?.value,
      docs: [...($("docs").files ?? [])].map((f) => `${f.name}:${f.type}:${f.size}`),
      news: $("news").getAttribute("aria-checked"),
    };
  });

test("fills every native control by its label, with the values given", async ({ page }) => {
  await serve(page, { "/native": NATIVE });
  const spec = formSpec({
    url: `${ORIGIN}/native`,
    fields: {
      name: text(),
      email: email(),
      age: number(),
      bio: textarea(),
      start: date(),
      opens: time(),
      tint: color(),
      terms: checkbox(),
      city: select(),
      topics: multiselect(),
      plan: radio(),
      docs: file().multiple(),
      news: toggle(),
    },
  });
  const form = await openForm(page, spec);
  const pdf = makeFile("pdf");
  await form.fill({
    name: "Alex",
    email: "alex@example.test",
    age: 3,
    bio: "Two\nlines",
    start: "2024-02-29",
    opens: "09:30",
    tint: "#ff8800",
    terms: true,
    city: { path: ["Germany", "Berlin"] },
    topics: ["API", { value: "mobile" }],
    plan: "Team",
    docs: [pdf, new URL("./serve.ts", import.meta.url)],
    news: true,
  });
  expect(await values(page)).toEqual({
    name: "Alex",
    email: "alex@example.test",
    age: "3",
    bio: "Two\nlines",
    start: "2024-02-29",
    opens: "09:30",
    tint: "#ff8800",
    terms: true,
    city: "ber",
    topics: ["api", "mobile"],
    plan: "team",
    docs: [`${pdf.name}:application/pdf:${pdf.size}`, expect.stringMatching(/^serve\.ts:/)],
    news: "true",
  });
});

test("fills generated values, the same for the same seed", async ({ page }) => {
  await serve(page, { "/native": NATIVE });
  const spec = formSpec({
    url: `${ORIGIN}/native`,
    fields: {
      name: text().required().maxLength(20),
      age: number().min(18).max(99),
      start: date().min("2024-01-01").max("2024-12-31"),
      city: select().exclude(["Baghdad"]),
      plan: radio().options(["Free", "Team"]),
      terms: checkbox().required(),
    },
  });
  const first = await (await openForm(page, spec, { seed: 3 })).fill();
  const filled = await values(page);
  expect(filled.name.length).toBeGreaterThan(0);
  expect(Number(filled.age)).toBeGreaterThanOrEqual(18);
  expect(filled.start >= "2024-01-01" && filled.start <= "2024-12-31").toBe(true);
  expect(["ebl", "ber"]).toContain(filled.city);
  expect(["free", "team"]).toContain(filled.plan);
  expect(filled.terms).toBe(true);
  // The report names the options picked, not the random choice that picked them.
  const city = first.find((f) => f.field === "city")?.value;
  expect(["Erbil", "Berlin"]).toContain(city);
  expect(first.find((f) => f.field === "plan")?.value).toBe(
    filled.plan === "free" ? "Free" : "Team",
  );
  const again = await (await openForm(page, spec, { seed: 3 })).fill();
  expect(await values(page)).toEqual(filled);
  expect(again).toEqual(first);
});

test("unchecks, clears and leaves empty with null", async ({ page }) => {
  await serve(page, { "/native": NATIVE });
  const spec = formSpec({
    url: `${ORIGIN}/native`,
    fields: { name: text(), terms: checkbox(), city: select() },
  });
  const form = await openForm(page, spec);
  await form.fill({ name: "x", terms: true, city: "Erbil" });
  await form.fill({ name: null, terms: null, city: null });
  expect(await values(page)).toMatchObject({ name: "", terms: false, city: "" });
});

const ARIA = `
<span id="cat-label">Category</span>
<div id="cat" role="combobox" tabindex="0" aria-labelledby="cat-label" aria-expanded="false" aria-controls="cat-list">Choose</div>
<div id="cat-list" role="listbox" aria-labelledby="cat-label" hidden></div>
<span id="where-label">Place</span>
<div id="where" role="combobox" tabindex="0" aria-labelledby="where-label" aria-expanded="false" aria-controls="where-tree">Choose</div>
<ul id="where-tree" role="tree" hidden>
  <li role="treeitem" aria-expanded="false"><span>Europe</span>
    <ul role="group" hidden>
      <li role="treeitem" aria-expanded="false"><span>Germany</span>
        <ul role="group" hidden><li role="treeitem">Berlin</li><li role="treeitem">Munich</li></ul>
      </li>
    </ul>
  </li>
</ul>
<script>
  const cat = document.getElementById("cat"), list = document.getElementById("cat-list");
  cat.addEventListener("click", () => {
    list.hidden = false; cat.setAttribute("aria-expanded", "true");
    // Options arrive later, as if from an API.
    setTimeout(() => {
      list.innerHTML = ["Books", "Games", "Tools"].map((n) => '<div role="option" data-value="' + n.toLowerCase() + '">' + n + '</div>').join("");
      for (const o of list.children) o.addEventListener("click", () => {
        cat.textContent = o.textContent; cat.dataset.value = o.dataset.value; list.hidden = true; cat.setAttribute("aria-expanded", "false");
      });
    }, 300);
  });
  const where = document.getElementById("where"), tree = document.getElementById("where-tree");
  where.addEventListener("click", () => { tree.hidden = false; where.setAttribute("aria-expanded", "true"); });
  for (const item of tree.querySelectorAll("[role=treeitem]")) item.addEventListener("click", (event) => {
    event.stopPropagation();
    const group = item.querySelector(":scope > [role=group]");
    if (group) { group.hidden = !group.hidden; item.setAttribute("aria-expanded", String(!group.hidden)); return; }
    where.textContent = item.textContent; tree.hidden = true; where.setAttribute("aria-expanded", "false");
  });
</script>`;

test("chooses from an ARIA combobox whose options load late, and from a tree by path", async ({
  page,
}) => {
  await serve(page, { "/aria": ARIA });
  const spec = formSpec({
    url: `${ORIGIN}/aria`,
    fields: { cat: select({ label: "Category" }), where: select({ label: "Place" }) },
  });
  const form = await openForm(page, spec);
  await form.fill({ cat: { value: "games" }, where: { path: ["Europe", "Germany", "Munich"] } });
  await expect(page.locator("#cat")).toHaveText("Games");
  await expect(page.locator("#where")).toHaveText("Munich");
  // Any option the page offers, seeded.
  await openForm(page, spec, { seed: 9 }).then((f) =>
    f.fill({ where: { path: ["Europe", "Germany", "Berlin"] } }),
  );
  await expect(page.locator("#cat")).toHaveText(/^(Books|Games|Tools)$/);
});

test("finds fields by any locate, and says what it tried when it cannot", async ({ page }) => {
  await serve(page, {
    "/locate": `
      <input placeholder="Search here">
      <div data-qa="first"><input data-testid="x"></div><div data-qa="second"><input data-testid="x"></div>
      <section><h2>Billing</h2><label>Street <input></label></section>
      <section><h2>Shipping</h2><label>Street <input></label></section>`,
  });
  const spec = formSpec({
    url: `${ORIGIN}/locate`,
    timeout: 300,
    fields: {
      query: text({ locate: { placeholder: "Search here" } }),
      second: text({ locate: { testId: "x", nth: 1 } }),
      shipping: text({ locate: { label: "Street", within: "section:has(h2:text('Shipping'))" } }),
    },
  });
  const form = await openForm(page, spec);
  await form.fill({ query: "q", second: "2", shipping: "Main St" });
  expect(
    await page.locator("input").evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value)),
  ).toEqual(["q", "", "2", "", "Main St"]);
  const ambiguous = formSpec({ url: `${ORIGIN}/locate`, timeout: 300, fields: { street: text() } });
  const error = await (await openForm(page, ambiguous)).fill().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(FormError);
  expect((error as Error).message).toBe(
    [
      "locate form › street: not found within 300 ms. Tried:",
      '  - locator("[data-spectarum-field=\\"street\\"]"): nothing',
      "  - getByLabel(/^\\s*Street\\s*(?:\\*|\\(required\\))?\\s*$/i): 2 elements, give nth or a narrower locate",
      '  - getByRole("textbox", { name: /^\\s*Street\\s*(?:\\*|\\(required\\))?\\s*$/i }): 2 elements, give nth or a narrower locate',
    ].join("\n"),
  );
});

test("names both sides when the builder does not match the page", async ({ page }) => {
  await serve(page, { "/native": NATIVE });
  const spec = formSpec({ url: `${ORIGIN}/native`, fields: { name: checkbox() } });
  await expect((await openForm(page, spec)).fill()).rejects.toThrow(
    "name: the spec says checkbox(), but the page has <input>. Use the builder for what the page shows, or a custom fill.",
  );
});

test("types key by key, keeps text, runs hooks and custom fills", async ({ page }) => {
  await serve(page, {
    "/keys": `<label for="code">Code</label><input id="code" value="AB-">
      <label for="log">Log</label><input id="log">
      <div id="picker" aria-label="Picker" role="textbox" tabindex="0"></div>
      <script>document.getElementById("code").addEventListener("keydown", (e) => document.getElementById("log").value += e.key);</script>`,
  });
  const calls: string[] = [];
  const spec = formSpec({
    url: `${ORIGIN}/keys`,
    fields: {
      code: text({
        input: "type",
        clear: false,
        beforeFill: () => void calls.push("before"),
        afterFill: async (control, value) =>
          void calls.push(`after ${await control.inputValue()} ${String(value)}`),
      }),
      picker: text({
        fill: async (control, value) =>
          control.evaluate((el, v) => (el.textContent = `picked ${v}`), value),
      }),
    },
  });
  await (await openForm(page, spec)).fill({ code: "123", picker: "2024" });
  await expect(page.locator("#log")).toHaveValue("123");
  await expect(page.locator("#picker")).toHaveText("picked 2024");
  expect(calls).toEqual(["before", "after AB-123 123"]);
});

type Place = (lat: unknown, lng: unknown) => void;

test("a custom fill sees every field's value, so one widget can set two", async ({ page }) => {
  // A map pin: clicking places latitude and longitude at once, into hidden inputs.
  await serve(page, {
    "/pin": `<div id="map" role="application" aria-label="Map" data-at=""></div>
      <input id="lat" name="latitude" type="hidden"><input id="lng" name="longitude" type="hidden">
      <script>
        window.place = (lat, lng) => {
          document.getElementById("lat").value = lat;
          document.getElementById("lng").value = lng;
          document.getElementById("map").dataset.at = lat + "," + lng;
        };
      </script>`,
  });
  const seen: string[] = [];
  const spec = formSpec({
    url: `${ORIGIN}/pin`,
    fields: {
      latitude: number({
        locate: { role: "application", name: "Map" },
        fill: async (_control, value, { values, key, page }) => {
          seen.push(key);
          await page.evaluate(
            ([lat, lng]) => (window as unknown as { place: Place }).place(lat, lng),
            [value, values.longitude],
          );
        },
      }),
      // Set by the latitude field's pin.
      longitude: number({ locate: { role: "application", name: "Map" }, fill: () => {} }),
    },
  });
  await (await openForm(page, spec)).fill({ latitude: 36.19, longitude: 44.01 });
  await expect(page.locator("#map")).toHaveAttribute("data-at", "36.19,44.01");
  // A case's wrong value reaches the widget too.
  await (await openForm(page, spec)).fill({ latitude: 36.19, longitude: 500 });
  await expect(page.locator("#map")).toHaveAttribute("data-at", "36.19,500");
  expect(seen).toEqual(["latitude", "latitude"]);
});

test("uploads through a button that opens the file chooser", async ({ page }) => {
  await serve(page, {
    "/upload": `<button type="button" id="pick" onclick="document.getElementById('hidden').click()">Upload avatar</button>
      <input id="hidden" type="file" style="display:none" onchange="document.getElementById('out').textContent = this.files[0].name">
      <p id="out"></p>`,
  });
  const spec = formSpec({
    url: `${ORIGIN}/upload`,
    fields: { avatar: file({ locate: { role: "button", name: "Upload avatar" } }) },
  });
  const png = makeFile("image");
  await (await openForm(page, spec)).fill({ avatar: png });
  await expect(page.locator("#out")).toHaveText(png.name);
});

test("fills a conditional field only when its condition holds in the page", async ({ page }) => {
  await serve(page, {
    "/when": `<form>
      <fieldset><legend>Plan</legend>
        <label><input type="radio" name="plan" value="free" onchange="sync()"> Free</label>
        <label><input type="radio" name="plan" value="team" onchange="sync()"> Team</label>
      </fieldset>
      <div id="box" hidden><label for="company">Company</label><input id="company"></div>
      <script>function sync() { document.getElementById("box").hidden = !document.querySelector("[value=team]").checked; }</script>
    </form>`,
  });
  const spec = formSpec({
    url: `${ORIGIN}/when`,
    fields: { plan: radio(), company: text().required().when({ field: "plan", is: "Team" }) },
  });
  const free = await (await openForm(page, spec)).fill({ plan: "Free", company: "Acme" });
  expect(free.find((f) => f.field === "company")?.filled).toBe(false);
  await expect(page.locator("#company")).toHaveValue("");
  const team = await (await openForm(page, spec)).fill({ plan: "team", company: "Acme" });
  expect(team.find((f) => f.field === "company")?.filled).toBe(true);
  await expect(page.locator("#company")).toHaveValue("Acme");
});

test("never picks a disabled option at random, and takes an option by its value", async ({
  page,
}) => {
  await serve(page, {
    "/choices": `
<fieldset><legend>Plan</legend>
  <label><input type="radio" name="plan" value="free" disabled> Free</label>
  <label><input type="radio" name="plan" value="team"> Team</label>
  <label><input type="radio" name="plan" value="gold" disabled> Gold</label>
</fieldset>
<label for="status">Status</label>
<select id="status"><option value="">Choose…</option><option value="active">Active</option><option value="suspended">Suspended</option></select>`,
  });
  const spec = formSpec({
    url: `${ORIGIN}/choices`,
    fields: { plan: radio(), status: select() },
  });
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    await (await openForm(page, spec, { seed })).fill({ status: "suspended" });
    await expect(page.locator("input[name=plan]:checked")).toHaveValue("team");
    await expect(page.locator("#status")).toHaveValue("suspended");
  }
});

test("masks passwords and credential fields in what a failure reports", async ({ page }) => {
  await serve(page, {
    "/login": `<form><label for="email">Email</label><input id="email">
      <label for="password">Password</label><input id="password" type="password">
      <label for="pin">Pin</label><input id="pin">
      <button type="submit">Sign in</button></form>`,
  });
  const spec = formSpec({
    url: `${ORIGIN}/login`,
    fields: { email: text(), password: password(), pin: text() },
    success: { text: "Welcome", timeout: 300 },
  });
  const form = await openForm(page, spec);
  await form.fill({ email: "ada@example.test", password: "hunter2-secret", pin: "4321" });
  await page.evaluate(() =>
    document.querySelector("form")?.addEventListener("submit", (e) => e.preventDefault()),
  );
  await form.submit();
  const failure = await form.expectAccepted().then(
    () => undefined,
    (error: Error) => error.message,
  );
  expect(failure).toContain('email: "ada@example.test"');
  expect(failure).toContain("password: [redacted]");
  expect(failure).toContain("pin: [redacted]");
  expect(failure).not.toContain("hunter2-secret");
  expect(failure).not.toContain("4321");
});

test("says when a value function reads api on a form opened without one", async ({ page }) => {
  await serve(page, { "/api-less": `<label for="team">Team</label><input id="team">` });
  const spec = formSpec({
    url: `${ORIGIN}/api-less`,
    fields: {
      team: text().value(({ api }) => String((api as unknown as { teams: unknown }).teams)),
    },
  });
  await expect((await openForm(page, spec)).fill()).rejects.toThrow(
    "api-less form: a value or options function used api.teams, and this form has no api: run it in formSuite, or pass api to openForm.",
  );
});

/** A multiselect whose form preselects one option; a click on an option toggles it, with a chip. */
const PRESELECTED = `
<span id="p-label">Platforms</span>
<div><span id="chips"><b>Admin Portal</b></span><input id="p" role="combobox" aria-labelledby="p-label" aria-expanded="false" aria-controls="p-list"></div>
<ul id="p-list" role="listbox" aria-multiselectable="true" hidden>
  <li role="option" aria-selected="true">Admin Portal</li>
  <li role="option" aria-selected="false">Dispatcher</li>
</ul>
<script>
  const input = document.getElementById("p"), list = document.getElementById("p-list");
  const chips = () => [...list.children].filter((o) => o.getAttribute("aria-selected") === "true")
    .map((o) => "<b>" + o.textContent + "</b>").join("");
  input.addEventListener("click", () => { list.hidden = false; input.setAttribute("aria-expanded", "true"); });
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[role=option]");
    option.setAttribute("aria-selected", String(option.getAttribute("aria-selected") !== "true"));
    document.getElementById("chips").innerHTML = chips();
  });
</script>`;

test("keeps a multiselect option the form already chose, and adds the rest", async ({ page }) => {
  await serve(page, { "/preselected": PRESELECTED });
  const spec = formSpec({
    url: `${ORIGIN}/preselected`,
    fields: { platforms: multiselect({ label: "Platforms" }) },
  });
  await (await openForm(page, spec)).fill({
    platforms: [{ label: "Admin Portal" }, { label: "Dispatcher" }],
  });
  await expect(page.locator("#chips b")).toHaveText(["Admin Portal", "Dispatcher"]);
});
