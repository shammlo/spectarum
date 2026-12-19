import { expect, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { formSpec, text } from "@spectarum/ui";
import { formSuite, mockRoutes } from "../src/forms/index.js";
import { register } from "../src/index.js";
import { ORIGIN, serve } from "./serve.js";

// A page that shows what browser it runs in, and the items an API gives it.
const PAGES = {
  "/env": `<form><label for="n">Name</label><input id="n"></form>
<p id="env"></p><p id="now"></p><ul id="items"></ul><p id="state"></p>
<script>
  document.getElementById("env").textContent = JSON.stringify({
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    width: screen.width,
    dark: matchMedia("(prefers-color-scheme: dark)").matches,
    touch: "ontouchstart" in window,
  });
  document.getElementById("now").textContent = new Date().toISOString();
  fetch("/api/items").then(async (response) => {
    const items = response.ok ? await response.json() : [];
    document.getElementById("state").textContent = !response.ok
      ? "Something went wrong (" + response.status + ")"
      : items.length === 0 ? "No items yet" : items.length + " items";
  }, () => { document.getElementById("state").textContent = "Offline"; });
</script>`,
};

const spec = formSpec({ url: `${ORIGIN}/env`, fields: { n: text({ locate: "#n" }) } });
const env = async (page: import("@playwright/test").Page) =>
  JSON.parse((await page.locator("#env").textContent()) ?? "{}") as Record<string, unknown>;

// Every case once per browser of the matrix, each in a context Playwright makes with its settings.
register([
  formSuite(spec, {
    title: "browser matrix",
    generated: false,
    browser: { timezone: "Asia/Baghdad" },
    matrix: ["mobile", "rtl", "dark"],
    beforeOpen: (page) => serve(page, PAGES, { "GET /api/items": { status: 200, body: [] } }),
    cases: [
      {
        title: "runs in its browser",
        async run(form) {
          const shown = await env(form.page);
          const variant = test.info().titlePath.at(-2);
          // The suite's own browser holds in every variant of the matrix.
          expect(shown.timezone).toBe("Asia/Baghdad");
          if (variant === "mobile") expect(shown).toMatchObject({ width: 390, touch: true });
          if (variant === "rtl") expect(shown.language).toBe("ar");
          if (variant === "dark") expect(shown.dark).toBe(true);
        },
      },
    ],
  }),
]);

test("the matrix declares one suite per browser", () => {
  const titles = planCases(
    formSuite(spec, {
      generated: false,
      matrix: { phone: "mobile", wide: { viewport: { width: 1600, height: 900 } } },
      cases: [{ title: "x", run() {} }],
    }),
  ).map((c) => c.titlePath.join(" › "));
  expect(titles).toEqual(["env form › phone › x", "env form › wide › x"]);
});

test("bad browser options are refused with their path", () => {
  expect(() => formSuite(spec, { browser: { locale: "??" } })).toThrow(
    /formSuite\(env form\): browser.locale: must be a language tag/,
  );
  expect(() => formSuite(spec, { matrix: ["watch" as never] })).toThrow(/matrix.watch: no preset/);
  expect(() => formSuite(spec, { clock: { time: "someday" } })).toThrow(
    /clock.time: must be a date/,
  );
  expect(() =>
    formSuite(spec, { mock: { "FETCH api/items": { status: 999, wait: 1 } as never } }),
  ).toThrow(
    /mock\["FETCH api\/items"\]: the key must be a method and a path.*\.wait: unknown option.*\.status: must be an HTTP status/,
  );
});

async function runScripted(
  page: import("@playwright/test").Page,
  options: Parameters<typeof formSuite>[1],
  check: (page: import("@playwright/test").Page) => Promise<void>,
) {
  const [planned] = planCases(
    formSuite(spec, {
      ...options,
      generated: false,
      beforeOpen: (p) => serve(p, PAGES, { "GET /api/items": { status: 200, body: [{}, {}] } }),
      cases: [{ title: "checks", run: (form) => check(form.page) }],
    }),
  );
  if (!planned) throw new Error("no case");
  const result = await executeCase(planned, undefined, { fixtures: { page } });
  if (result.status === "failed") throw result.error;
}

test("clock starts the page at a fixed time", async ({ page }) => {
  await runScripted(page, { clock: { time: "2026-03-01T09:00:00Z" } }, async (p) => {
    expect(await p.locator("#now").textContent()).toMatch(/^2026-03-01T09:00:0\d\.\d+Z$/);
  });
});

test("mock answers the page's requests: error, empty, slow and offline states", async ({
  page,
}) => {
  await runScripted(page, {}, async (p) => {
    await expect(p.locator("#state")).toHaveText("2 items");
  });
  await runScripted(page, { mock: { "GET /api/items": { status: 500 } } }, async (p) => {
    await expect(p.locator("#state")).toHaveText("Something went wrong (500)");
  });
  await runScripted(page, { mock: { "GET /api/*": { body: [] } } }, async (p) => {
    await expect(p.locator("#state")).toHaveText("No items yet");
  });
  await runScripted(page, { mock: { "* /api/**": { abort: true } } }, async (p) => {
    await expect(p.locator("#state")).toHaveText("Offline");
  });
  await runScripted(
    page,
    { mock: { "GET /api/items": { body: [{}], delayMs: 600 } } },
    async (p) => {
      await expect(p.locator("#state")).toHaveText("");
      await expect(p.locator("#state")).toHaveText("1 items", { timeout: 3000 });
    },
  );
});

test("mockRoutes leaves other methods and paths to the server", async ({ page }) => {
  await serve(page, PAGES, { "GET /api/items": { status: 200, body: [{}, {}, {}] } });
  await mockRoutes(page, { "POST /api/items": { status: 500 }, "GET /api/other": { body: [] } });
  await page.goto(`${ORIGIN}/env`);
  await expect(page.locator("#state")).toHaveText("3 items");
});
