import { expect, type Locator, type Page } from "@playwright/test";
import { slug } from "@spectarum/core";
import type { FormSpec, ResponseSpec, Where } from "@spectarum/ui";
import { toLocates } from "@spectarum/ui/internal";
import { type FormDriver, tabTo } from "./driver.js";
import { FormError, resolve } from "./locate.js";
import { requestIs, showing } from "./success.js";

export const SERVER_ERROR_CASE = "shows an error when the server fails";
export const UNSAVED_CASE = "warns before leaving with unsaved changes";
export const KEYBOARD_CASE = "fills and submits with the keyboard";
export const VISUAL_CASE = "looks as it did";
export const UNSAFE_TEXT_CASE = "shows unsafe text as text";

/**
 * The form's request answers with a server error, and the page must say so, and not show
 * success. `true` fails the request `success.response` describes with a 500.
 */
export interface ServerErrorOptions {
  /** The request to fail, when the spec's `success.response` does not say: `"POST /api/staff"`. */
  readonly request?: string;
  /** Defaults to 500. */
  readonly status?: number;
  /**
   * What the page shows: `/something went wrong/i`. Defaults to any alert or live message
   * (`role="alert"`, `role="status"`, `aria-live`) with text.
   */
  readonly text?: string | RegExp;
}

/**
 * Leaving a form with changes must ask first. `true`: closing the page brings up the browser's
 * "Leave site?" (`beforeunload`). For a guard of the app's own, `leave` is what navigates away
 * (a link, a Cancel button) and `text` what its dialog says.
 */
export interface UnsavedChangesOptions {
  readonly leave?: Where;
  /** Defaults to any dialog (`role="dialog"` or `"alertdialog"`). */
  readonly text?: string | RegExp;
}

/** A screenshot of the open form compared with the last accepted one (`toHaveScreenshot`). */
export interface VisualOptions {
  /** What changes on every run, painted over: a date, an avatar. */
  readonly mask?: Where;
  /** The share of pixels that may differ: `0.01`. Defaults to Playwright's (none). */
  readonly maxDiffPixelRatio?: number;
  /** The whole page, not only what fits the window. Defaults to `true`. */
  readonly fullPage?: boolean;
}

/**
 * Text that would run as HTML if a page put it in unescaped: saved through the form, it must show
 * as the text it is. `true` puts it in every plain text field the form has (text, textarea or
 * search, without a pattern, long enough to hold it), submits, and checks the page after.
 */
export interface UnsafeTextOptions {
  /** The fields to put it in. Defaults to every plain text field that can hold it. */
  readonly fields?: readonly string[];
  /**
   * A page where the saved text shows, relative to `baseURL`: a list, `"/app/categories"`. Opened
   * after the form is accepted, it must show the text as text, and run nothing.
   */
  readonly shownAt?: string;
}

/** What runs if a page treats the text as HTML: it sets a flag on `window`. */
const UNSAFE = "<img src=x onerror=spUnsafe=1>";

const TYPED = new Set([
  "text",
  "email",
  "password",
  "url",
  "phone",
  "search",
  "textarea",
  "number",
]);
const ALERT = '[role="alert"], [role="status"], [aria-live]:not([aria-live="off"])';

/** What is wrong with the extra cases' options, one line each. */
export function extraCaseProblems(
  spec: FormSpec,
  options: {
    readonly serverError?: unknown;
    readonly unsavedChanges?: unknown;
    readonly keyboard?: unknown;
    readonly visual?: unknown;
    readonly unsafeText?: unknown;
  },
): string[] {
  const problems: string[] = [];
  const { serverError, unsavedChanges, keyboard, visual, unsafeText } = options;
  if (unsafeText !== undefined && unsafeText !== false) {
    const given = unsafeText === true ? {} : unsafeText;
    if (typeof given !== "object" || given === null) {
      problems.push("unsafeText: must be true or { fields, shownAt }");
    } else {
      const { fields, shownAt, ...rest } = given as Record<string, unknown>;
      for (const key of Object.keys(rest))
        problems.push(`unsafeText.${key}: unknown option (expected fields or shownAt)`);
      if (shownAt !== undefined && typeof shownAt !== "string")
        problems.push('unsafeText.shownAt: must be a path, such as "/app/categories"');
      if (fields !== undefined && !Array.isArray(fields))
        problems.push('unsafeText.fields: must be a list of field keys, such as ["name"]');
      else {
        try {
          unsafeFields(spec, fields as readonly string[] | undefined);
        } catch (error) {
          problems.push((error as Error).message.replace(/\.$/, ""));
        }
      }
    }
  }
  if (serverError !== undefined && serverError !== false) {
    const given = serverError === true ? {} : serverError;
    if (typeof given !== "object" || given === null) {
      problems.push("serverError: must be true or { request, status, text }");
    } else {
      const { request, status, text, ...rest } = given as Record<string, unknown>;
      for (const key of Object.keys(rest))
        problems.push(`serverError.${key}: unknown option (expected request, status or text)`);
      if (request !== undefined && !(typeof request === "string" && requestOf(request))) {
        problems.push(
          'serverError.request: must be a method and a path, such as "POST /api/staff"',
        );
      }
      if (request === undefined && spec.success?.response === undefined) {
        problems.push(
          'serverError: say which request to fail, with request: "POST /api/staff" or the spec\'s success.response',
        );
      }
      if (
        status !== undefined &&
        !(typeof status === "number" && Number.isInteger(status) && status >= 500 && status <= 599)
      ) {
        problems.push("serverError.status: must be a server error, from 500 to 599");
      }
      if (text !== undefined && typeof text !== "string" && !(text instanceof RegExp))
        problems.push("serverError.text: must be a string or a pattern");
    }
  }
  if (unsavedChanges !== undefined && unsavedChanges !== false && unsavedChanges !== true) {
    if (typeof unsavedChanges !== "object" || unsavedChanges === null) {
      problems.push("unsavedChanges: must be true or { leave, text }");
    } else {
      const { leave, text, ...rest } = unsavedChanges as Record<string, unknown>;
      for (const key of Object.keys(rest))
        problems.push(`unsavedChanges.${key}: unknown option (expected leave or text)`);
      if (leave !== undefined) {
        try {
          toLocates(leave as Where, "unsavedChanges.leave");
        } catch (error) {
          problems.push((error as Error).message.replace(/\.$/, ""));
        }
      }
      if (text !== undefined && typeof text !== "string" && !(text instanceof RegExp))
        problems.push("unsavedChanges.text: must be a string or a pattern");
    }
  }
  if (keyboard !== undefined && typeof keyboard !== "boolean")
    problems.push("keyboard: must be true or false");
  if (visual !== undefined && visual !== false && visual !== true) {
    if (typeof visual !== "object" || visual === null) {
      problems.push("visual: must be true or { mask, maxDiffPixelRatio, fullPage }");
    } else {
      const { mask, maxDiffPixelRatio, fullPage, ...rest } = visual as Record<string, unknown>;
      for (const key of Object.keys(rest))
        problems.push(
          `visual.${key}: unknown option (expected mask, maxDiffPixelRatio or fullPage)`,
        );
      if (mask !== undefined) {
        try {
          toLocates(mask as Where, "visual.mask");
        } catch (error) {
          problems.push((error as Error).message.replace(/\.$/, ""));
        }
      }
      if (
        maxDiffPixelRatio !== undefined &&
        !(typeof maxDiffPixelRatio === "number" && maxDiffPixelRatio >= 0 && maxDiffPixelRatio <= 1)
      ) {
        problems.push("visual.maxDiffPixelRatio: must be a number from 0 to 1");
      }
      if (fullPage !== undefined && typeof fullPage !== "boolean")
        problems.push("visual.fullPage: must be true or false");
    }
  }
  return problems;
}

/** `"POST /api/staff"` as a request to match, or `undefined` when it is not one. */
function requestOf(text: string): ResponseSpec | undefined {
  const match = /^([A-Z]+) (\/\S*)$/.exec(text);
  return match ? { method: match[1] as string, path: match[2] as string } : undefined;
}

/** Fills the form, fails its request with a server error, submits, and expects an error. */
export async function serverErrorCase(
  form: FormDriver,
  spec: FormSpec,
  options: ServerErrorOptions,
  step: <T>(title: string, body: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const want = (
    options.request ? requestOf(options.request) : spec.success?.response
  ) as ResponseSpec;
  const status = options.status ?? 500;
  let failed = 0;
  await form.page.route(
    () => true,
    async (route) => {
      const request = route.request();
      if (!requestIs(request.method(), request.url(), want)) {
        await route.fallback();
        return;
      }
      failed++;
      await route.fulfill({ status, json: { message: "Internal Server Error" } });
    },
  );
  await step("fill", () => form.fill());
  const before = new Set(await showing(form.page, form.success, form.frame));
  await step("submit", () => form.submit());
  await step(`expect an error for the ${status}`, async () => {
    const shown =
      options.text === undefined
        ? form.frame.locator(ALERT).filter({ hasText: /\S/ })
        : form.frame.getByText(options.text);
    await expect(shown.first()).toBeVisible();
    if (failed === 0) {
      throw new FormError(
        `${spec.name}: the form never sent the request to fail (${options.request ?? "success.response"}), so the error shown is not about it.`,
      );
    }
    const success = (await showing(form.page, form.success, form.frame)).filter(
      (sign) => !before.has(sign),
    );
    if (success.length > 0) {
      throw new FormError(
        `${spec.name}: the server answered ${status}, yet the page shows success (${success.join(", ")}).`,
      );
    }
  });
}

/** Fills the form, then leaves it, and expects to be asked first. */
export async function unsavedChangesCase(
  form: FormDriver,
  spec: FormSpec,
  options: UnsavedChangesOptions,
  step: <T>(title: string, body: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const page = form.page;
  await step("fill", () => form.fill());
  if (options.leave === undefined) {
    await step("close the page and expect the browser to ask first", async () => {
      const asked = page.waitForEvent("dialog", { timeout: 5000 }).catch(() => undefined);
      await page.close({ runBeforeUnload: true });
      const dialog = await asked;
      if (dialog?.type() !== "beforeunload") {
        throw new FormError(
          `${spec.name}: the page closed with unsaved changes without asking (no beforeunload dialog).`,
        );
      }
      // Stay: the case ends on the page, unchanged.
      await dialog.dismiss();
    });
    return;
  }
  const leave = options.leave;
  await step("leave the form and expect to be asked first", async () => {
    const url = page.url();
    const target = await firstOf(page, leave);
    await target.click();
    const asked =
      options.text === undefined
        ? page.getByRole("alertdialog").or(page.getByRole("dialog"))
        : page.getByText(options.text);
    await expect(asked.first()).toBeVisible();
    expect(page.url(), `${spec.name}: left the page before asking`).toBe(url);
  });
}

/** Reaches every field with Tab, types text fields with the keyboard, submits with Enter. */
export async function keyboardCase(
  form: FormDriver,
  spec: FormSpec,
  step: <T>(title: string, body: () => Promise<T>) => Promise<T>,
): Promise<void> {
  // Values for every field; choices and other widgets keep what the driver set.
  const filled = await step("fill", () => form.fill());
  await form.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const { field, value, filled: shown } of filled) {
    if (!shown) continue;
    const kind = spec.fields[field]?.kind;
    await step(`reach ${field} with Tab`, async () => {
      const control = await form.field(field);
      await tabTo(form.page, control, `${spec.name} › ${field}`);
      if (
        kind !== undefined &&
        TYPED.has(kind) &&
        (typeof value === "string" || typeof value === "number")
      ) {
        await form.page.keyboard.press("ControlOrMeta+a");
        await form.page.keyboard.press("Delete");
        await form.page.keyboard.type(String(value));
      }
    });
  }
  await step("submit with Enter", () => form.submit({ keyboard: true }));
  await step("expect the form to accept it", () => form.expectAccepted());
}

/** Compares a screenshot of the open form with the one accepted before. */
export async function visualCase(
  page: Page,
  spec: FormSpec,
  options: VisualOptions,
): Promise<void> {
  const mask =
    options.mask === undefined
      ? []
      : toLocates(options.mask, "visual.mask").map((where) => resolve(page, where));
  await expect(page).toHaveScreenshot(`${slug(spec.name)}.png`, {
    animations: "disabled",
    caret: "hide",
    fullPage: options.fullPage ?? true,
    mask,
    ...(options.maxDiffPixelRatio !== undefined && {
      maxDiffPixelRatio: options.maxDiffPixelRatio,
    }),
  });
}

async function firstOf(page: Page, where: Where): Promise<Locator> {
  const list = toLocates(where, "unsavedChanges.leave").map((item) => resolve(page, item));
  return list.reduce((a, b) => a.or(b)).first();
}

/** The fields unsafe text goes in: those given, or every plain text field that can hold it. */
export function unsafeFields(spec: FormSpec, given?: readonly string[]): string[] {
  const length = UNSAFE.length + 12;
  const fits = (key: string) => {
    const def = spec.fields[key];
    return (
      def !== undefined &&
      ["text", "textarea", "search"].includes(def.kind) &&
      def.pattern === undefined &&
      (def.maxLength === undefined || def.maxLength >= length) &&
      (def.minLength === undefined || def.minLength <= length)
    );
  };
  if (given) {
    for (const key of given) {
      if (!(key in spec.fields))
        throw new TypeError(
          `unsafeText.fields: no field "${key}" (fields: ${Object.keys(spec.fields).join(", ")}).`,
        );
      if (!fits(key))
        throw new TypeError(
          `unsafeText.fields: "${key}" cannot hold the text: it needs a text, textarea or search field without a pattern that takes ${length} characters.`,
        );
    }
    return [...given];
  }
  const found = Object.keys(spec.fields).filter(fits);
  if (found.length === 0) {
    throw new TypeError(
      `unsafeText: the form has no plain text field that takes ${length} characters; name one with fields.`,
    );
  }
  return found;
}

/**
 * Saves text that runs if treated as HTML, then checks it did not run, on the form's page and on
 * `shownAt`, where it must also show as the text it is.
 */
export async function unsafeTextCase(
  form: FormDriver,
  spec: FormSpec,
  options: UnsafeTextOptions,
  step: <T>(title: string, body: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const page = form.page;
  const fields = unsafeFields(spec, options.fields);
  // A mark of its own, so a unique field takes it and the text can be found again.
  const text = `${UNSAFE}sp${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss().catch(() => {});
  });
  const ran = async (where: string) => {
    // An image that fails to load fires its handler a moment later.
    await page.waitForTimeout(500);
    const flagged = await page.evaluate(
      () =>
        (window as unknown as { spUnsafe?: number }).spUnsafe === 1 ||
        document.querySelector('img[onerror*="spUnsafe"]') !== null,
    );
    if (flagged || dialogs.length > 0) {
      throw new FormError(
        `${spec.name}: the text put in ${fields.join(", ")} ran as HTML ${where}: ${JSON.stringify(text)} became an element${dialogs.length > 0 ? ` and opened a dialog ("${dialogs[0]}")` : ""}. Show saved text as text (escape it), not as markup.`,
      );
    }
  };
  await step(`fill ${fields.join(", ")} with ${JSON.stringify(UNSAFE)}`, () =>
    form.fill(Object.fromEntries(fields.map((key) => [key, text]))),
  );
  await step("submit", () => form.submit());
  await step("expect the form to accept it", () => form.expectAccepted());
  await step("expect it not to run on the form's page", () => ran("on the form's page"));
  const shownAt = options.shownAt;
  if (shownAt !== undefined) {
    await step(`open ${shownAt}`, () => page.goto(shownAt));
    await step(`expect ${shownAt} to show it as text`, async () => {
      // Markup it became is the failure to report; text missing for another reason comes after.
      await page.waitForLoadState("load");
      await ran(`on ${shownAt}`);
      await expect(
        page.getByText(text).first(),
        `${spec.name}: ${shownAt} does not show the saved text ${JSON.stringify(text)}`,
      ).toBeVisible();
    });
  }
}
