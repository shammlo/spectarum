import { expect, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { formSpec, password, select, text } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { register } from "../src/index.js";
import { ORIGIN, serve } from "./serve.js";

// A sign-up form whose script checks what browsers do not: a name of spaces only, and a password
// confirmation that differs. Seats show for any plan but Free; an invoice address for Team or
// Business; a reason when no referral code is given. `lenient` misses the two checks, as a
// regression would.

const PAGE = (lenient: boolean) => `
<form id="f" novalidate>
  <label for="name">Name</label><input id="name" required><p id="name-err" hidden></p>
  <label for="password">Password</label><input id="password" type="password" required minlength="8"><p id="password-err" hidden></p>
  <label for="confirm">Confirm password</label><input id="confirm" type="password"><p id="confirm-err" hidden></p>
  <label for="plan">Plan</label>
  <select id="plan"><option value="">Choose</option><option>Free</option><option>Team</option><option>Business</option></select>
  <div id="seats-row" hidden><label for="seats">Seats</label><input id="seats" required><p id="seats-err" hidden></p></div>
  <div id="invoice-row" hidden><label for="invoice">Invoice address</label><input id="invoice" required><p id="invoice-err" hidden></p></div>
  <label for="referral">Referral code</label><input id="referral">
  <div id="reason-row"><label for="reason">How did you hear about us?</label><input id="reason" required><p id="reason-err" hidden></p></div>
  <button type="submit">Sign up</button>
</form>
<p id="done" role="status"></p>
<script>
  const lenient = ${lenient};
  const $ = (id) => document.getElementById(id);
  const sync = () => {
    $("seats-row").hidden = $("plan").value === "" || $("plan").value === "Free";
    $("invoice-row").hidden = !["Team", "Business"].includes($("plan").value);
    $("reason-row").hidden = $("referral").value.trim() !== "";
  };
  $("plan").onchange = sync;
  $("referral").oninput = sync;
  const show = (id, message) => {
    $(id).setAttribute("aria-invalid", "true");
    $(id).setAttribute("aria-errormessage", id + "-err");
    $(id + "-err").hidden = false;
    $(id + "-err").textContent = message;
  };
  $("f").addEventListener("submit", (event) => {
    event.preventDefault();
    for (const id of ["name", "password", "confirm", "seats", "invoice", "reason"]) {
      $(id).removeAttribute("aria-invalid");
      $(id + "-err").hidden = true;
    }
    let bad = false;
    const name = $("name").value;
    if (name === "" || (!lenient && name.trim() === "")) { show("name", "Enter your name."); bad = true; }
    if ($("password").value.length < 8) { show("password", "Use 8 characters or more."); bad = true; }
    if (!lenient && $("confirm").value !== $("password").value) { show("confirm", "The passwords do not match."); bad = true; }
    for (const id of ["seats", "invoice", "reason"]) {
      if (!$(id + "-row").hidden && $(id).value.trim() === "") { show(id, "Required."); bad = true; }
    }
    if (!bad) $("done").textContent = "Welcome aboard.";
  });
</script>`;

const pages = { "/strict": PAGE(false), "/lenient": PAGE(true) };

function signupForm(path: string) {
  return formSpec({
    name: "signup form",
    url: `${ORIGIN}${path}`,
    fields: {
      name: text().required("Enter your name.").notBlank("Enter your name."),
      password: password().required().minLength(8),
      confirm: password({ label: "Confirm password" }).matches("password", /do not match/),
      plan: select().options(["Free", "Team", "Business"]),
      seats: text().required().when({ field: "plan", not: "Free" }),
      invoice: text({ label: "Invoice address" })
        .required()
        .when({
          field: "plan",
          in: ["Team", "Business"],
        }),
      referral: text({ label: "Referral code" }),
      reason: text({ label: "How did you hear about us?" })
        .required()
        .when({ field: "referral", empty: true }),
    },
    submit: { name: "Sign up" },
    success: { text: "Welcome aboard." },
  });
}

// Every case passes on a form that checks blank names and mismatched passwords.
register([formSuite(signupForm("/strict"), { beforeOpen: (page) => serve(page, pages) })]);

test("plans a blank case, a mismatch case and one case per conditional field", () => {
  expect(planCases(formSuite(signupForm("/strict"))).map((c) => c.titlePath.at(-1))).toEqual([
    "submits a valid form",
    "rejects missing name",
    "rejects blank name",
    "rejects missing password",
    "rejects password of 7 characters",
    "rejects confirm that does not match password",
    "rejects missing seats",
    "rejects missing invoice",
    "rejects missing reason",
  ]);
});

test("fails the blank and mismatch cases on a form that misses those checks", async ({ page }) => {
  await serve(page, pages);
  const results: Record<string, string> = {};
  for (const planned of planCases(formSuite(signupForm("/lenient"), { errorTimeout: 1500 }))) {
    const result = await executeCase(planned, undefined, { fixtures: { page } });
    results[planned.titlePath.at(-1) as string] = result.status;
  }
  expect(results).toMatchObject({
    "submits a valid form": "passed",
    "rejects blank name": "failed",
    "rejects confirm that does not match password": "failed",
    "rejects missing seats": "passed",
    "rejects missing reason": "passed",
  });
});
