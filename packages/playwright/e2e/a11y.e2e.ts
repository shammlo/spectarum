import { expect, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { formSpec, text } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

// A labelled form passes; one with an unlabelled input and an image without alt text does not.
const PAGES = {
  "/good": `<main><h1>Sign up</h1><form><label for="n">Name</label><input id="n" name="n"><button>Save</button></form></main>`,
  // Fades in, as a dialog does, beside a spinner that never stops.
  "/fading": `<style>@keyframes in { from { color: #eee } to { color: #000 } } @keyframes spin { to { rotate: 1turn } }</style><main style="animation: in 1.5s"><h1>Sign up</h1><form><label for="n">Name</label><input id="n" name="n"><button>Save</button></form><span style="display:inline-block;animation:spin 1s linear infinite">*</span></main>`,
  "/bad": `<main><h1>Sign up</h1><form><img src="/x.png"><input id="n" name="n"><button>Save</button></form></main>`,
};

// The fixture server's pages have no lang attribute: left out of every check here.
const NO_LANG = ["html-has-lang"];

async function a11yCase(
  page: import("@playwright/test").Page,
  path: string,
  a11y: { disable?: string[] } = {},
) {
  await serve(page, PAGES);
  const spec = formSpec({ url: `${ORIGIN}${path}`, fields: { n: text({ locate: "#n" }) } });
  const options = { ...a11y, disable: [...NO_LANG, ...(a11y.disable ?? [])] };
  const [planned] = planCases(formSuite(spec, { a11y: options, valid: false, generated: false }));
  if (!planned) throw new Error("no case");
  const result = await executeCase(planned, undefined, { fixtures: { page } });
  return [planned.titlePath.at(-1), result.status, (result.error as Error | undefined)?.message];
}

test("an a11y case passes a page axe finds nothing wrong with", async ({ page }) => {
  expect(await a11yCase(page, "/good")).toEqual([
    "has no accessibility violations",
    "passed",
    undefined,
  ]);
});

test("it waits for the page to finish fading in, not for a spinner", async ({ page }) => {
  expect(await a11yCase(page, "/fading")).toEqual([
    "has no accessibility violations",
    "passed",
    undefined,
  ]);
});

test("it fails with each violation, and leaves out what `disable` names", async ({ page }) => {
  const [, status, message] = await a11yCase(page, "/bad");
  expect(status).toBe("failed");
  expect(message).toMatch(/^bad form: 2 accessibility violations:/);
  expect(message).toMatch(/- image-alt \(critical\): .*, at img\. https:/);
  expect(message).toMatch(/- label \(critical\): /);

  const [, quiet] = await a11yCase(page, "/bad", { disable: ["image-alt", "label"] });
  expect(quiet).toBe("passed");
});
