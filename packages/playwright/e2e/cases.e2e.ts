import { expect, type Page, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { checkbox, email, formSpec, text } from "@spectarum/ui";
import { type FormSuiteOptions, formSuite } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

const SAVE = (onError: string) => `
<form id="f"><label for="n">Name</label><input id="n" required>
<label for="e">Email</label><input id="e" type="email" required>
<label><input type="checkbox" id="c"> Subscribe</label>
<button type="submit">Save</button></form><div id="out"></div>
<script>
  document.getElementById("f").addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await fetch("/api/save", { method: "POST", body: "{}" });
    const out = document.getElementById("out");
    if (response.ok) out.innerHTML = '<p data-spectarum-success>Saved</p>';
    else ${onError}
  });
</script>`;

const GUARD = (guarded: boolean) => `
<form><label for="n">Name</label><input id="n"><button type="submit">Save</button></form>
<a href="/elsewhere" id="back">Back</a><div id="ask"></div>
<script>
  let dirty = false;
  document.getElementById("n").addEventListener("input", () => { dirty = true; });
  ${
    guarded
      ? `window.addEventListener("beforeunload", (event) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } });
  document.getElementById("back").addEventListener("click", (event) => {
    if (!dirty) return;
    event.preventDefault();
    document.getElementById("ask").innerHTML = '<div role="dialog" aria-label="Unsaved">Discard your changes?</div>';
  });`
      : ""
  }
</script>`;

const PAGES = {
  "/save": SAVE(
    `out.innerHTML = '<div role="alert">Could not save (' + response.status + ')</div>';`,
  ),
  // Swallows the error: the user never learns the save failed.
  "/save-silent": SAVE("void 0;"),
  // Pretends it worked.
  "/save-lies": SAVE(
    `out.innerHTML = '<p data-spectarum-success>Saved</p><div role="alert">Oops</div>';`,
  ),
  "/guard": GUARD(true),
  "/no-guard": GUARD(false),
  "/elsewhere": "<h1>Elsewhere</h1>",
  // The email input is out of the tab order: a keyboard user cannot reach it.
  "/trap": SAVE("void 0;").replace('type="email" required', 'type="email" required tabindex="-1"'),
};

const API = { "POST /api/save": { status: 201, body: { id: 1 } } };

const fields = {
  name: text({ locate: "#n" }),
  email: email({ locate: "#e" }),
  subscribe: checkbox({ locate: "#c" }),
};

async function run(page: Page, path: string, options: FormSuiteOptions, spec = saveSpec(path)) {
  const [planned] = planCases(
    formSuite(spec, {
      generated: false,
      ...options,
      beforeOpen: (p) => serve(p, PAGES, API),
    }),
  );
  if (!planned) throw new Error("no case");
  const result = await executeCase(planned, undefined, { fixtures: { page } });
  return [
    planned.titlePath.at(-1),
    result.status,
    (result.error as Error | undefined)?.message?.split("\n")[0],
  ];
}

function saveSpec(path: string) {
  return formSpec({
    name: "save form",
    url: `${ORIGIN}${path}`,
    fields,
    success: { response: { method: "POST", path: "/api/save" }, text: "Saved" },
  });
}

test.describe("serverError", () => {
  test("passes when the page shows an error and no success", async ({ page }) => {
    expect(await run(page, "/save", { serverError: true })).toEqual([
      "shows an error when the server fails",
      "passed",
      undefined,
    ]);
    expect(
      (await run(page, "/save", { serverError: { status: 503, text: "Could not save (503)" } }))[1],
    ).toBe("passed");
  });

  test("fails when the page says nothing, or shows success", async ({ page }) => {
    const [, silent, why] = await run(page, "/save-silent", { serverError: true });
    expect(silent).toBe("failed");
    expect(why).toMatch(/toBeVisible|Timed out/);
    const [, lies, lie] = await run(page, "/save-lies", { serverError: true });
    expect(lies).toBe("failed");
    expect(lie).toBe("save form: the server answered 500, yet the page shows success (text).");
  });

  test("needs to know the request, and checks its options", () => {
    const noResponse = formSpec({ name: "x form", url: `${ORIGIN}/save`, fields });
    expect(() => formSuite(noResponse, { serverError: true })).toThrow(
      /serverError: say which request to fail/,
    );
    expect(() =>
      formSuite(noResponse, { serverError: { request: "POST /api/save" } }),
    ).not.toThrow();
    expect(() =>
      formSuite(saveSpec("/save"), { serverError: { status: 404, request: "save" } }),
    ).toThrow(
      /serverError.request: must be a method and a path.*serverError.status: must be a server error/,
    );
  });
});

test.describe("unsavedChanges", () => {
  test("passes when closing a changed form asks first", async ({ page }) => {
    const spec = formSpec({
      name: "guard form",
      url: `${ORIGIN}/guard`,
      fields: { n: text({ locate: "#n" }) },
    });
    expect(await run(page, "/guard", { unsavedChanges: true }, spec)).toEqual([
      "warns before leaving with unsaved changes",
      "passed",
      undefined,
    ]);
  });

  test("fails when the page lets the changes go", async ({ page }) => {
    const spec = formSpec({
      name: "guard form",
      url: `${ORIGIN}/no-guard`,
      fields: { n: text({ locate: "#n" }) },
    });
    const [, status, why] = await run(page, "/no-guard", { unsavedChanges: true }, spec);
    expect(status).toBe("failed");
    expect(why).toBe(
      "guard form: the page closed with unsaved changes without asking (no beforeunload dialog).",
    );
  });

  test("checks the app's own guard when leaving by a link", async ({ page }) => {
    const options = { unsavedChanges: { leave: "#back", text: "Discard your changes?" } };
    const guarded = formSpec({
      name: "guard form",
      url: `${ORIGIN}/guard`,
      fields: { n: text({ locate: "#n" }) },
    });
    expect((await run(page, "/guard", options, guarded))[1]).toBe("passed");
    const open = formSpec({
      name: "guard form",
      url: `${ORIGIN}/no-guard`,
      fields: { n: text({ locate: "#n" }) },
    });
    expect((await run(page, "/no-guard", options, open))[1]).toBe("failed");
  });
});

test.describe("keyboard", () => {
  test("reaches each field with Tab, types, and submits with Enter", async ({ page }) => {
    expect(await run(page, "/save", { keyboard: true })).toEqual([
      "fills and submits with the keyboard",
      "passed",
      undefined,
    ]);
    // What was typed is what the form holds.
    expect(await page.locator("#n").inputValue()).not.toBe("");
  });

  test("fails on a field Tab cannot reach", async ({ page }) => {
    const [, status, why] = await run(page, "/trap", { keyboard: true });
    expect(status).toBe("failed");
    expect(why).toBe(
      "save form › email: Tab never reached it in 300 presses, so a keyboard user cannot get there.",
    );
  });
});
