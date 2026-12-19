import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { executeCase, planCases } from "@spectarum/core/internal";
import { formSpec, text } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { ORIGIN, serve } from "./serve.js";

// Blocks of colour and no text, so the screenshot is the same in every Chromium on Linux.
const box = (id: string, color: string) =>
  `<div id="${id}" style="width:120px;height:60px;background:${color}"></div>`;
const look = (stamp: string, field: string) =>
  `<style>body{margin:0;background:#fff}</style>
<input id="n" aria-label="Name" style="all:unset;display:block;width:120px;height:30px;background:${field}">
${box("a", "#1e88e5")}${box("stamp", stamp)}`;
const PAGES = {
  "/look": look("#43a047", "#eeeeee"),
  // The stamp changed (as a date would): masked, it does not count.
  "/look-stamp": look("#e53935", "#eeeeee"),
  // The field changed: a real difference.
  "/look-field": look("#43a047", "#fdd835"),
};

// Screenshots differ between operating systems, so the baseline is per platform; the one in the
// repository is Linux's, which CI uses. Elsewhere these tests wait for a baseline of your own:
// `pnpm --filter @spectarum/playwright exec playwright test visual --update-snapshots` makes one.
// It stays on your machine (see .gitignore).
const baseline = new URL(
  `./visual.e2e.ts-snapshots/look-form-${process.platform}.png`,
  import.meta.url,
);
const noBaseline = `No ${process.platform} baseline: run the visual tests once with --update-snapshots.`;

// The baseline was taken with the stamp masked, as every run of the case is.
async function visual(page: Page, path: string, options: { mask?: string } = { mask: "#stamp" }) {
  await page.setViewportSize({ width: 200, height: 200 });
  const spec = formSpec({
    name: "look form",
    url: `${ORIGIN}${path}`,
    fields: { n: text({ locate: "#n" }) },
  });
  const [planned] = planCases(
    formSuite(spec, {
      generated: false,
      visual: options.mask ? { mask: options.mask } : true,
      beforeOpen: (p) => serve(p, PAGES),
    }),
  );
  if (!planned) throw new Error("no case");
  const result = await executeCase(planned, undefined, { fixtures: { page } });
  return [planned.titlePath.at(-1), result.status, (result.error as Error | undefined)?.message];
}

test("a form that looks as before passes", async ({ page }) => {
  test.skip(!existsSync(baseline), noBaseline);
  expect(await visual(page, "/look")).toEqual(["looks as it did", "passed", undefined]);
  // What the mask hides may change.
  expect((await visual(page, "/look-stamp"))[1]).toBe("passed");
});

test("a changed look fails", async ({ page }) => {
  test.skip(!existsSync(baseline), noBaseline);
  const [, changed, why] = await visual(page, "/look-field");
  expect(changed).toBe("failed");
  expect(why).toMatch(/Screenshot comparison failed|pixels .* are different/);
  // Unmasked, the stamp counts too.
  expect((await visual(page, "/look", {}))[1]).toBe("failed");
});

test("visual options are checked", () => {
  const spec = formSpec({
    name: "look form",
    url: `${ORIGIN}/look`,
    fields: { n: text({ locate: "#n" }) },
  });
  expect(() => formSuite(spec, { visual: { maxDiffPixelRatio: 2, blur: 1 } as never })).toThrow(
    /visual.blur: unknown option.*visual.maxDiffPixelRatio: must be a number from 0 to 1/,
  );
});
