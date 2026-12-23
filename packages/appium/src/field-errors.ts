import type { FieldDef } from "@spectarum/ui";
import { isShown, rectOf, toastWith, type Way } from "./find.js";
import { screenTexts, textsBelow } from "./screen.js";
import { type TextMatch, textMatches } from "./selectors.js";
import { IDS } from "./strategies.js";

/** What one error rule found. */
export interface ErrorReading {
  /** The rule: the way it looked, or `text near the field`. */
  readonly rule: string;
  /** Whether it shows an error. */
  readonly found: boolean;
  /** The error's text, when it has one. */
  readonly text: string;
}

/** A field's error, with what each rule found. */
export interface FieldErrorReport {
  /** The field's key. */
  readonly field: string;
  /** Whether any rule found an error. */
  readonly found: boolean;
  /** The error's text, empty when none was found. */
  readonly text: string;
  /** What each rule found, in the order they were tried. */
  readonly readings: readonly ErrorReading[];
}

/** What the "text near the field" rule must leave out. */
export interface NearText {
  /** Texts on the screen before anything was filled: labels, headings, hints. */
  readonly before: ReadonlySet<string>;
  /** Texts that are parts of the form, not messages: labels, options, the submit button. */
  readonly parts: readonly TextMatch[];
  /** What the field was filled with. */
  readonly value: string | undefined;
  /** The message the error should have, when the spec says. */
  readonly message: TextMatch | undefined;
}

export const NEAR = "text near the field";

/** A character counter, as a field with a maximum length shows (`7/50`): never an error. */
const COUNTER = /^\d+\s*\/\s*\d+$/;

/**
 * The text an element shows: its text, else its accessibility label, unless that label is one of
 * `ids` (a native Android view can carry its identifier as its content description).
 */
export async function textOf(
  element: WebdriverIO.Element,
  ids: readonly string[] = [],
): Promise<string> {
  try {
    const text = (await element.getText()).trim();
    if (text !== "") return text;
  } catch {
    // Some elements have no text; their label may say it.
  }
  for (const name of ["content-desc", "label"]) {
    try {
      const value = await element.getAttribute(name);
      if (value && value.trim() !== "" && !ids.includes(value.trim())) return value.trim();
    } catch {
      // Not on this platform.
    }
  }
  return "";
}

/**
 * Reads a field's error now, without waiting: each of its ways (its `error`, or the id
 * `<field>-error`), whose element must show some text, and, for a field without `error`, a new
 * text close below the field.
 */
export async function readErrors(
  driver: WebdriverIO.Browser,
  key: string,
  def: FieldDef,
  ways: readonly Way[],
  control: WebdriverIO.Element | undefined,
  near: NearText,
): Promise<FieldErrorReport> {
  const readings: ErrorReading[] = [];
  const ids = [
    IDS.error(key),
    ...(def.error ?? []).flatMap((l) => (typeof l === "object" && "testId" in l ? [l.testId] : [])),
  ];
  for (const way of ways) {
    // An error element counts only when it shows a message: apps often keep an empty one on the
    // screen (`<Text testID="email-error">{error}</Text>`), as Playwright's driver also requires.
    let text = "";
    for (const element of await way.all(driver)) {
      if (!(await isShown(element))) continue;
      text = await textOf(element, ids);
      if (text !== "") break;
    }
    readings.push({ rule: way.how, found: text !== "", text });
  }
  // An error the spec finds by its text may show in a toast, which is not one of the app's views.
  for (const locate of def.error ?? []) {
    if (driver.isIOS || typeof locate !== "object" || !("text" in locate)) continue;
    if (readings.some((r) => r.found)) break;
    const toast = await toastWith(driver, locate.text);
    if (toast) readings.push({ rule: "a toast", found: true, text: toast });
  }
  if (def.error === undefined && control && !readings.some((r) => r.found)) {
    readings.push(await nearReading(driver, control, near));
  }
  const first = readings.find((r) => r.found);
  return { field: key, found: first !== undefined, text: first?.text ?? "", readings };
}

async function nearReading(
  driver: WebdriverIO.Browser,
  control: WebdriverIO.Element,
  near: NearText,
): Promise<ErrorReading> {
  const none = { rule: NEAR, found: false, text: "" };
  const rect = await rectOf(control);
  if (!rect) return none;
  let source: string;
  try {
    source = await driver.getPageSource();
  } catch {
    return none;
  }
  const candidates = textsBelow(screenTexts(source), rect).filter(
    ({ text }) =>
      !COUNTER.test(text) &&
      !near.before.has(text) &&
      text !== near.value &&
      !near.parts.some((part) => textMatches(text, part, typeof part === "string")),
  );
  const hit =
    near.message === undefined
      ? candidates[0]
      : candidates.find(({ text }) => textMatches(text, near.message as TextMatch));
  return hit ? { rule: NEAR, found: true, text: hit.text } : none;
}

/** Whether a report shows an error with `message`, or any error when there is none. */
export function shows(report: FieldErrorReport, message: TextMatch | undefined): boolean {
  return report.readings.some(
    (r) => r.found && (message === undefined || textMatches(r.text, message)),
  );
}
