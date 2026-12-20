import { expect, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { email, formSpec, text } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { register } from "../src/index.js";
import { ORIGIN, serve } from "./serve.js";

// A team page: the form adds a member, the page says who was added, and /members lists everyone
// (kept in sessionStorage). `safe` shows names as text; the unsafe pages put them in as HTML, one on
// the form's page and one only on the list, as a regression in either place would.

const FORM = (unsafe: boolean) => `
<form id="f" novalidate>
  <label for="name">Name</label><input id="name" required maxlength="80">
  <label for="email">Email</label><input id="email" type="email" required>
  <label for="code">Code</label><input id="code" maxlength="6">
  <button type="submit">Add member</button>
</form>
<p id="done" role="status"></p>
<script>
  document.getElementById("f").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = document.getElementById("name").value;
    const all = JSON.parse(sessionStorage.getItem("members") ?? "[]");
    sessionStorage.setItem("members", JSON.stringify([...all, name]));
    const done = document.getElementById("done");
    if (${unsafe}) done.innerHTML = "Added " + name + ".";
    else done.textContent = "Added " + name + ".";
  });
</script>`;

const LIST = (unsafe: boolean) => `
<ul id="members"></ul>
<script>
  for (const name of JSON.parse(sessionStorage.getItem("members") ?? "[]")) {
    const item = document.createElement("li");
    if (${unsafe}) item.innerHTML = name;
    else item.textContent = name;
    document.getElementById("members").append(item);
  }
</script>`;

const pages = {
  "/safe": FORM(false),
  "/members": LIST(false),
  "/unsafe-form": FORM(true),
  "/unsafe-list": FORM(false),
  "/members-unsafe": LIST(true),
};

function memberForm(path: string) {
  return formSpec({
    name: "member form",
    url: `${ORIGIN}${path}`,
    fields: {
      name: text().required().maxLength(80),
      email: email().required(),
      code: text().maxLength(6),
    },
    submit: { name: "Add member" },
    success: { text: /^Added / },
  });
}

register([
  formSuite(memberForm("/safe"), {
    beforeOpen: (page) => serve(page, pages),
    generated: false,
    unsafeText: { shownAt: `${ORIGIN}/members` },
  }),
]);

async function run(path: string, shownAt: string, page: import("@playwright/test").Page) {
  await serve(page, pages);
  const [planned] = planCases(
    formSuite(memberForm(path), { generated: false, unsafeText: { shownAt } }),
  );
  if (!planned) throw new Error("no case");
  return executeCase(planned, undefined, { fixtures: { page } });
}

test("fails when the form's page puts the text in as HTML", async ({ page }) => {
  const result = await run("/unsafe-form", `${ORIGIN}/members`, page);
  expect(result.status).toBe("failed");
  expect((result.error as Error).message).toMatch(
    /^member form: the text put in name ran as HTML on the form's page: "<img src=x onerror=spUnsafe=1>sp\w+" became an element\. Show saved text as text \(escape it\), not as markup\.$/,
  );
});

test("fails when only the list puts it in as HTML", async ({ page }) => {
  const result = await run("/unsafe-list", `${ORIGIN}/members-unsafe`, page);
  expect(result.status).toBe("failed");
  expect((result.error as Error).message).toMatch(
    /^member form: the text put in name ran as HTML on http:\/\/form\.test\/members-unsafe: /,
  );
});

test("picks the plain text fields that can hold the text, and names those that cannot", () => {
  const titles = planCases(formSuite(memberForm("/safe"), { unsafeText: true })).map((c) =>
    c.titlePath.at(-1),
  );
  expect(titles).toContain("shows unsafe text as text");
  expect(() => formSuite(memberForm("/safe"), { unsafeText: { fields: ["code"] } })).toThrow(
    'unsafeText.fields: "code" cannot hold the text: it needs a text, textarea or search field without a pattern that takes 42 characters',
  );
  expect(() => formSuite(memberForm("/safe"), { unsafeText: { fields: ["nme"] } })).toThrow(
    'unsafeText.fields: no field "nme" (fields: name, email, code)',
  );
  expect(() => formSuite(memberForm("/safe"), { unsafeText: { show: "/x" } as never })).toThrow(
    "unsafeText.show: unknown option (expected fields or shownAt)",
  );
});
