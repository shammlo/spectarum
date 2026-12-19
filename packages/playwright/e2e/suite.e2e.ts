import { expect, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { email, formSpec, number, text } from "@spectarum/ui";
import { FormAcceptedError, formSuite } from "../src/forms/index.js";
import { register } from "../src/index.js";
import { ORIGIN, serve } from "./serve.js";

/**
 * An account form whose script checks every field and posts the account. `mode` breaks it:
 * "lenient" takes any age, "partial" creates the account and then shows the age error anyway,
 * "server" leaves the age to an API that answers 422 without saying which field.
 */
function accountPage(mode: "strict" | "lenient" | "partial" | "server", endpoint: string): string {
  return `
<form id="f" novalidate>
  <label for="name">Name</label><input id="name"><p id="name-err" hidden></p>
  <label for="email">Email</label><input id="email" type="email"><p id="email-err" hidden></p>
  <label for="age">Age</label><input id="age" type="number"><p id="age-err" hidden></p>
  <p class="alert" hidden></p>
  <button type="submit">Save</button>
</form>
<p id="done" role="status"></p>
<script>
  const mode = ${JSON.stringify(mode)};
  const [form, name, email, age, done] = ["f", "name", "email", "age", "done"].map((id) => document.getElementById(id));
  const show = (id, message) => {
    const input = document.getElementById(id), error = document.getElementById(id + "-err");
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-errormessage", id + "-err");
    error.hidden = false;
    error.textContent = message;
  };
  const ageWrong = () => age.value === "" || Number(age.value) < 18;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    for (const id of ["name", "email", "age"]) {
      document.getElementById(id).removeAttribute("aria-invalid");
      document.getElementById(id + "-err").hidden = true;
    }
    let bad = false;
    if (!name.value) { show("name", "Name is required."); bad = true; }
    if (!/^[^@\\s]+@[^@\\s]+$/.test(email.value)) { show("email", "Enter an email."); bad = true; }
    else if (email.value === "taken@example.test") { show("email", "That email is taken."); bad = true; }
    if (mode === "strict" && ageWrong()) { show("age", "You must be 18 or over."); bad = true; }
    if (bad) return;
    const response = await fetch(${JSON.stringify(endpoint)}, { method: "POST", body: "{}" });
    if (mode === "partial" && ageWrong()) { show("age", "You must be 18 or over."); return; }
    if (response.ok) done.textContent = "Account saved.";
    else { const alert = document.querySelector(".alert"); alert.hidden = false; alert.textContent = "Could not save."; }
  });
</script>`;
}

const API = {
  "POST /api/accounts": { status: 201, body: { data: { id: 7 } } },
  "POST /api/strict": { status: 422, body: { message: "The given data was invalid." } },
};

function accountForm(path: string, endpoint = "/api/accounts") {
  return formSpec({
    name: "account form",
    url: `${ORIGIN}${path}`,
    fields: {
      name: text().required("Name is required."),
      email: email().required(),
      age: number().required().min(18),
    },
    submit: { name: "Save" },
    success: {
      text: "Account saved.",
      response: { method: "POST", path: endpoint, status: 201 },
    },
  });
}

const pages = {
  "/strict": accountPage("strict", "/api/accounts"),
  "/lenient": accountPage("lenient", "/api/accounts"),
  "/partial": accountPage("partial", "/api/accounts"),
  "/server": accountPage("server", "/api/strict"),
};

// The suite as Playwright tests: every case of a form that checks its fields passes.
register([
  formSuite(accountForm("/strict"), {
    beforeOpen: (page) => serve(page, pages, API),
    tags: ["forms"],
    cases: [
      { title: "rejects a taken email", set: { email: "taken@example.test" }, error: "email" },
      { title: "accepts an age of 18", set: { age: 18 } },
      {
        title: "keeps what was typed after an error",
        async run(form, { page }) {
          await form.fill({ name: null });
          await form.submit();
          await form.expectError("name", "Name is required.");
          await expect(page.getByLabel("Email")).not.toHaveValue("");
        },
      },
    ],
  }),
]);

test("plans one case per constraint, then the hand-written ones", () => {
  const plan = formSuite(accountForm("/strict"), {
    cases: [{ title: "rejects a taken email", error: "email" }],
    skip: { "rejects-age-of-17": "the form takes 17 for now" },
  });
  expect(planCases(plan).map((c) => [c.id, c.status, c.needs])).toEqual([
    ["account-form/submits-a-valid-form", "run", ["page"]],
    ["account-form/rejects-missing-name", "run", ["page"]],
    ["account-form/rejects-missing-email", "run", ["page"]],
    ["account-form/rejects-email-of-not-an-email", "run", ["page"]],
    ["account-form/rejects-missing-age", "run", ["page"]],
    ["account-form/rejects-age-of-17", "skip", ["page"]],
    ["account-form/rejects-a-taken-email", "run", ["page"]],
  ]);
  expect(() => formSuite(accountForm("/strict"), { skip: { "rejects age 17": "x" } })).toThrow(
    /skip names no case "rejects age 17" \(cases: submits a valid form, rejects missing name,/,
  );
  expect(() => formSuite(formSpec({ fields: { name: text() } }))).toThrow(
    "formSuite(form): the spec has no url, so a case cannot open the form on a fresh page.",
  );
});

test("runs only the hand-written cases, and names options it does not know", () => {
  const plan = formSuite(accountForm("/strict"), {
    generated: false,
    cases: [{ title: "rejects a taken email", error: "email" }],
  });
  expect(planCases(plan).map((c) => c.id)).toEqual(["account-form/rejects-a-taken-email"]);
  expect(() => formSuite(accountForm("/strict"), { afterAccept: () => {} } as never)).toThrow(
    "formSuite(account form): unknown option `afterAccept`: did you mean `afterAccepted`?",
  );
});

test("fails an invalid case the form accepts, and cleans up what it made", async ({ page }) => {
  await serve(page, pages, API);
  let cleaned = 0;
  const cases = planCases(
    formSuite(accountForm("/lenient"), {
      fields: ["age"],
      errorTimeout: 2000,
      afterAccepted: async (form) => {
        expect(await form.acceptedResponse?.json()).toEqual({ data: { id: 7 } });
        cleaned++;
      },
    }),
  );
  const results = [];
  for (const planned of cases)
    results.push(await executeCase(planned, undefined, { fixtures: { page } }));
  expect(results.map((r) => r.status)).toEqual(["passed", "failed", "failed"]);
  const [, missing, young] = results.map((r) => r.error as Error);
  expect(missing).toBeInstanceOf(FormAcceptedError);
  expect(young?.message).toMatch(
    /^account form › age: expected an error after filling 17, but the form accepted it: POST \/api\/accounts returned 201 and text "Account saved\." showed\.\nFilled:\n {2}- name: ".+"\n {2}- email: ".+"\n {2}- age: 17$/,
  );
  // The valid case and both wrongly accepted ones.
  expect(cleaned).toBe(3);
});

test("fails a case whose form shows the error but still made the record", async ({ page }) => {
  await serve(page, pages, API);
  const [planned] = planCases(
    formSuite(accountForm("/partial"), { valid: false, fields: ["age"], errorTimeout: 2000 }),
  );
  if (!planned) throw new Error("no case");
  const result = await executeCase(planned, undefined, { fixtures: { page } });
  expect((result.error as Error).message).toMatch(
    /^account form › age: expected an error after filling null, but the form accepted it: POST \/api\/accounts returned 201\./,
  );
});

test("reports the request when the field shows no error", async ({ page }) => {
  await serve(page, pages, API);
  const [planned] = planCases(
    formSuite(accountForm("/server", "/api/strict"), {
      valid: false,
      fields: ["age"],
      errorTimeout: 500,
    }),
  );
  if (!planned) throw new Error("no case");
  const result = await executeCase(planned, undefined, { fixtures: { page } });
  expect(result.status).toBe("failed");
  expect((result.error as Error).message).toBe(
    [
      "account form › age: expected an error after filling null. Rules tried:",
      '  - locator("[data-spectarum-error=\\"age\\"]"): nothing',
      "  - aria: nothing",
      "  - native: nothing",
      'Request: POST /api/strict returned 422 {"message":"The given data was invalid."}',
    ].join("\n"),
  );
  expect(result.steps.map((s) => [s.title, s.status])).toEqual([
    ["open the account form", "passed"],
    ["fill", "passed"],
    ["submit", "passed"],
    ["expect an error on age", "failed"],
  ]);
});

test("skips form cases when the runner gives no page", async () => {
  const [planned] = planCases(formSuite(accountForm("/strict")));
  if (!planned) throw new Error("no case");
  await expect(executeCase(planned, undefined)).resolves.toMatchObject({
    status: "skipped",
    skipReason: "needs page, which this runner does not give",
  });
});

test("passes a number case whose input drops the keystrokes, and says so", async ({ page }) => {
  // One quantity input keeps digits only, as many number fields do; the other takes any text
  // and leaves the check to the form.
  const quantityPage = (digitsOnly: boolean) => `
<form id="f" novalidate>
  <label for="qty">Quantity</label><input id="qty" inputmode="numeric"><p id="qty-err" hidden></p>
  <button type="submit">Save</button>
</form>
<p id="done" role="status"></p>
<script>
  const qty = document.getElementById("qty"), err = document.getElementById("qty-err");
  ${digitsOnly ? 'qty.addEventListener("input", () => { qty.value = qty.value.replace(/[^0-9]/g, ""); });' : ""}
  document.getElementById("f").addEventListener("submit", (e) => {
    e.preventDefault();
    if (qty.value === "" || Number(qty.value) < 0) {
      qty.setAttribute("aria-invalid", "true"); qty.setAttribute("aria-errormessage", "qty-err");
      err.hidden = false; err.textContent = "Zero or more."; return;
    }
    document.getElementById("done").textContent = "Saved.";
  });
</script>`;
  await serve(page, { "/digits": quantityPage(true), "/any": quantityPage(false) });
  const below = async (path: string) => {
    const spec = formSpec({
      name: "quantity form",
      url: `${ORIGIN}${path}`,
      fields: { qty: number({ label: "Quantity" }).required().min(0) },
      submit: { name: "Save" },
      success: { text: "Saved." },
    });
    const planned = planCases(formSuite(spec, { errorTimeout: 2000 })).find((c) =>
      c.titlePath.at(-1)?.endsWith("of -1"),
    );
    if (!planned) throw new Error("no -1 case");
    const result = await executeCase(planned, undefined, { fixtures: { page } });
    return [result.status, result.steps.at(-1)?.title];
  };
  // The digits-only input holds "1": it refused -1, which is the rule.
  expect(await below("/digits")).toEqual([
    "passed",
    'qty refused -1 as it was typed: it holds "1"',
  ]);
  // An input that takes -1 is still checked by its error.
  expect(await below("/any")).toEqual(["passed", "expect an error on qty"]);
});
