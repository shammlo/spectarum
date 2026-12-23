import { expect, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { formSpec, number, text } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

/** A form that takes names shorter than `most`, and quantities from `least`. */
const page = (most: number, least: number, maxlength = "") => `
<form novalidate>
  <label for="name">Name</label><input id="name" ${maxlength}><p id="name-err" hidden></p>
  <label for="quantity">Quantity</label><input id="quantity" type="number"><p id="quantity-err" hidden></p>
  <button type="submit">Save</button>
</form>
<p id="done" role="status"></p>
<script>
  const at = (id) => document.getElementById(id);
  const check = (id, bad, message) => {
    at(id).toggleAttribute("aria-invalid", bad);
    if (bad) { at(id).setAttribute("aria-invalid", "true"); at(id).setAttribute("aria-errormessage", id + "-err"); }
    at(id + "-err").hidden = !bad;
    at(id + "-err").textContent = bad ? message : "";
    return bad;
  };
  document.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = check("name", at("name").value.length > ${most}, "Too long.");
    const quantity = check("quantity", Number(at("quantity").value) < ${least}, "Too few.");
    if (!name && !quantity) at("done").textContent = "Saved.";
  });
</script>`;

const pages = {
  "/right": page(10, 1),
  "/off-by-one": page(9, 2),
  "/short-input": page(10, 1, 'maxlength="8"'),
};

async function failures(browser: import("@playwright/test").Page, path: string) {
  await serve(browser, pages);
  const spec = formSpec({
    name: "order form",
    url: `${ORIGIN}${path}`,
    fields: { name: text().required().maxLength(10), quantity: number().min(1) },
    success: { text: "Saved.", timeout: 1500 },
    timeout: 1000,
  });
  const found: string[] = [];
  const titles: string[] = [];
  for (const planned of planCases(
    formSuite(spec, { boundaries: true, except: [], errorTimeout: 1000 }),
  )) {
    if (!planned.titlePath.at(-1)?.startsWith("accepts")) continue;
    titles.push(planned.titlePath.at(-1) as string);
    const result = await executeCase(planned, undefined, { fixtures: { page: browser } as never });
    if (result.status === "failed") found.push(String((result.error as Error).message));
  }
  expect(titles).toEqual(["accepts name of 10 characters", "accepts quantity of 1"]);
  return found;
}

test("a form that keeps its limits accepts a value at each", async ({ page }) => {
  expect(await failures(page, "/right")).toEqual([]);
});

test("a form off by one refuses what its limits allow, and fails", async ({ page }) => {
  const found = await failures(page, "/off-by-one");
  expect(found).toHaveLength(2);
  expect(found[0]).toContain("Too long.");
  expect(found[1]).toContain("Too few.");
});

test("an input too short for the limit fails, though a script could fill it", async ({ page }) => {
  const found = await failures(page, "/short-input");
  expect(found).toEqual([
    expect.stringContaining(
      "its input takes 8 characters (maxlength), so nobody can type the 10 the spec allows",
    ),
  ]);
});
