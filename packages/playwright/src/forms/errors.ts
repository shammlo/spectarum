import type { Locator } from "@playwright/test";
import { type Constraint, type ErrorStrategy, errorStrategies, type FieldDef } from "@spectarum/ui";
import { explain, type Root, resolve } from "./locate.js";

/** What one error rule found. */
export interface ErrorReading {
  /** The rule: `aria`, `native`, or the locate it used. */
  readonly rule: string;
  /** Whether it shows an error. */
  readonly found: boolean;
  /** The error's text, when it has one. */
  readonly text: string;
  /**
   * The native rule only: the control's broken validity states (`tooShort`, `valueMissing`, …),
   * and whether the page set its own message with `setCustomValidity` (`customError`).
   */
  readonly validity?: readonly string[];
}

/** The validity state the browser sets when a value breaks each constraint. */
export const VALIDITY: Readonly<Partial<Record<Constraint, string>>> = {
  required: "valueMissing",
  minLength: "tooShort",
  maxLength: "tooLong",
  pattern: "patternMismatch",
  format: "typeMismatch",
  min: "rangeUnderflow",
  max: "rangeOverflow",
};

const CONTROLS =
  'input:not([type="hidden"]):not([aria-hidden="true"]), select, textarea, button:not([type="submit"]), [role="combobox"], [role="listbox"], [role="checkbox"], [role="switch"], [role="radio"], [role="textbox"], [contenteditable="true"], [contenteditable=""]';

let wrappers = 0;

/**
 * The element around a field and its messages: its `container`, else the highest ancestor that
 * holds no other field's control. A field directly in a form with others is its own wrapper.
 */
export async function wrapperOf(root: Root, control: Locator, def: FieldDef): Promise<Locator> {
  if (def.container !== undefined) {
    const container =
      typeof def.container === "string" ? { selector: def.container } : def.container;
    return resolve(root, container).filter({ has: control });
  }
  const token = `w${++wrappers}`;
  await control.evaluate(
    (el, { selector, token }) => {
      const own = new Set<Element>([el, ...el.querySelectorAll(selector)]);
      const others = (node: Element) =>
        [...node.querySelectorAll(selector)].some((item) => !own.has(item));
      let wrapper: Element = el;
      while (
        wrapper.parentElement &&
        wrapper.parentElement.tagName !== "FORM" &&
        wrapper.parentElement !== document.body &&
        !others(wrapper.parentElement)
      ) {
        wrapper = wrapper.parentElement;
      }
      wrapper.setAttribute("data-spectarum-wrapper", token);
    },
    { selector: CONTROLS, token },
  );
  return control.page().locator(`[data-spectarum-wrapper="${token}"]`);
}

/** Reads every error rule for a field once, in order. */
export async function readErrors(
  root: Root,
  key: string,
  def: FieldDef,
  control: Locator,
): Promise<readonly ErrorReading[]> {
  const readings: ErrorReading[] = [];
  let wrapper: Locator | undefined;
  for (const rule of errorStrategies(key, def)) {
    if (rule === "aria") {
      const aria = await readAria(control);
      if (aria.found && aria.text === "") {
        // Invalid, with no message linked to it: the field's own alert holds it, as in shadcn/ui's
        // Field, whose FieldError is a role="alert" beside the control.
        wrapper ??= await wrapperOf(root, control, def);
        const alert = await readElement(wrapper, { selector: '[role="alert"]' });
        if (alert.found) {
          readings.push({ rule: "aria, with the field's own alert", ...alert });
          continue;
        }
      }
      readings.push({ rule, ...aria });
    } else if (rule === "native") readings.push({ rule, ...(await readNative(control)) });
    else {
      // The default attribute rule names the field, so it is safe anywhere in the form; a locate
      // the spec gives is looked for only around the field.
      const named = typeof rule !== "function" && "attribute" in rule && rule.value === key;
      if (!named) wrapper ??= await wrapperOf(root, control, def);
      readings.push({
        rule: explain(rule),
        ...(await readElement(named ? root : (wrapper as Locator), rule)),
      });
    }
  }
  return readings;
}

async function readElement(scope: Root, rule: Exclude<ErrorStrategy, "aria" | "native">) {
  const located = resolve(scope, rule);
  const texts = await located.evaluateAll((items) =>
    items
      .filter(
        (item) =>
          !(item as HTMLElement).closest("[hidden]") &&
          (item as HTMLElement).getClientRects().length > 0,
      )
      .map((item) => (item.textContent ?? "").trim())
      .filter((text) => text !== ""),
  );
  return { found: texts.length > 0, text: texts.join(" ") };
}

async function readAria(control: Locator) {
  return control.evaluate((el) => {
    const items = [el, ...el.querySelectorAll("input, select, textarea, [role]")];
    const invalid = items.find((item) => item.getAttribute("aria-invalid") === "true");
    if (!invalid) return { found: false, text: "" };
    const ids = (
      invalid.getAttribute("aria-errormessage") ||
      invalid.getAttribute("aria-describedby") ||
      ""
    )
      .split(/\s+/)
      .filter(Boolean);
    const text = ids
      .map((id) => document.getElementById(id))
      .filter((item): item is HTMLElement => item !== null && !item.closest("[hidden]"))
      .map((item) => (item.textContent ?? "").trim())
      .filter(Boolean)
      .join(" ");
    return { found: true, text };
  });
}

async function readNative(control: Locator) {
  return control.evaluate((el) => {
    const own = [el, ...el.querySelectorAll("input, select, textarea, [role]")];
    // A component library's checkbox, switch, radio or select is a role element with a hidden
    // native input beside it, which holds the form's value and constraints (Base UI, Radix).
    const proxies = own
      .map((item) => item.nextElementSibling)
      .filter(
        (item): item is HTMLInputElement =>
          item instanceof HTMLInputElement && item.getAttribute("aria-hidden") === "true",
      );
    const items = [
      ...own.filter((item) => item.matches("input, select, textarea")),
      ...proxies,
    ] as HTMLInputElement[];
    const invalid = items.find(
      (item) => item.validity !== undefined && !item.validity.valid && !item.disabled,
    );
    if (!invalid) return { found: false, text: "" };
    const states = [
      "valueMissing",
      "typeMismatch",
      "patternMismatch",
      "tooLong",
      "tooShort",
      "rangeUnderflow",
      "rangeOverflow",
      "stepMismatch",
      "badInput",
      "customError",
    ] as const;
    const validity = states.filter((state) => invalid.validity[state]);
    return { found: true, text: invalid.validationMessage, validity };
  });
}

/** Whether an error's text is the expected one: a substring, or a pattern. */
export function matches(text: string, message: string | RegExp): boolean {
  return typeof message === "string" ? text.includes(message) : message.test(text);
}

/** A field's error, with what each rule found. */
export interface FieldErrorReport {
  /** The field's key. */
  readonly field: string;
  /** Whether any place showed an error. */
  readonly found: boolean;
  /** The error's text, empty when none was found. */
  readonly text: string;
  /** What each place an error was looked for held. */
  readonly readings: readonly ErrorReading[];
}

/**
 * Whether a field shows the error wanted. A message is the page's own text and must match. Without
 * one, any error does, except that the browser's own error must be the validity state the broken
 * constraint sets, so a wrong native error (or another language) never decides the case.
 */
export function shows(
  report: FieldErrorReport,
  want: { message: string | RegExp | undefined; validity: string | undefined },
): boolean {
  if (!report.found) return false;
  const { message, validity } = want;
  return report.readings.some((r) => {
    if (!r.found) return false;
    if (message !== undefined) return matches(r.text, message);
    if (r.validity && validity && !r.validity.includes("customError")) {
      return r.validity.includes(validity);
    }
    return true;
  });
}
