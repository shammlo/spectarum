import type { FormSpec, SuccessDef } from "@spectarum/ui";
import { FormError, firstLine, show, sleep } from "./errors.js";
import { selectorWay, shownNow, toastWith, wayOf } from "./find.js";
import { byDescription, byText, type Platform } from "./selectors.js";
import { IDS } from "./strategies.js";

/** The signs of success this package checks on a phone. */
export type SignName = "text" | "element" | "gone" | "check";

/** One sign of success, and how to read it. */
export interface Sign {
  readonly name: SignName;
  /** How a report names it: `text "Account created"`. */
  readonly label: string;
  /** Whether it shows now; `check` throws when it does not. */
  holds(): Promise<boolean>;
}

/** Signs that show at once and can tell an accepted form from a rejected one. */
const INSTANT: readonly SignName[] = ["text", "element"];

/**
 * How the form shows success: the spec's `success`, else an element with the identifier
 * `success`.
 */
export function successOf(spec: FormSpec): SuccessDef {
  return spec.success ?? { element: [{ testId: IDS.success }] };
}

/** The signs a success definition asks for, read on `driver`. */
export function signsOf(
  driver: WebdriverIO.Browser,
  success: SuccessDef,
  platform: Platform,
): Sign[] {
  const signs: Sign[] = [];
  if (success.text !== undefined) {
    const text = success.text;
    const way = selectorWay(`text ${show(text)}`, [
      byText(text, platform),
      byDescription(text, platform),
    ]);
    signs.push({
      name: "text",
      label: `text ${show(text)}`,
      holds: async () =>
        (await shownNow(driver, [way])) !== undefined ||
        (platform === "android" && (await toastWith(driver, text)) !== undefined),
    });
  }
  if (success.element !== undefined) {
    const ways = success.element.map((l, i) => wayOf(l, platform, `success.element[${i}]`));
    signs.push({
      name: "element",
      label: `element ${ways.map((w) => w.how).join(" or ")}`,
      holds: async () => (await shownNow(driver, ways)) !== undefined,
    });
  }
  if (success.gone !== undefined) {
    const ways = success.gone.map((l, i) => wayOf(l, platform, `success.gone[${i}]`));
    signs.push({
      name: "gone",
      label: `gone ${ways.map((w) => w.how).join(" or ")}`,
      holds: async () => (await shownNow(driver, ways)) === undefined,
    });
  }
  if (success.check !== undefined) {
    const check = success.check;
    signs.push({
      name: "check",
      label: "check",
      holds: async () => {
        await check(driver as never);
        return true;
      },
    });
  }
  return signs;
}

/** Waits for one sign until `timeout`; throws a one-line reason when it never holds. */
export async function waitFor(sign: Sign, timeout: number): Promise<void> {
  const deadline = Date.now() + timeout;
  let last: unknown;
  for (;;) {
    try {
      if (await sign.holds()) return;
      last = undefined;
    } catch (error) {
      last = error;
    }
    if (Date.now() >= deadline) {
      throw new FormError(
        last === undefined
          ? `${sign.name === "gone" ? "still shown" : "not shown"} after ${timeout} ms`
          : firstLine(last),
      );
    }
    await sleep(250);
  }
}

/** The instant signs that show now, never throwing. */
export async function showing(signs: readonly Sign[]): Promise<SignName[]> {
  const shown: SignName[] = [];
  for (const sign of signs) {
    if (!INSTANT.includes(sign.name)) continue;
    try {
      if (await sign.holds()) shown.push(sign.name);
    } catch {
      // Not showing.
    }
  }
  return shown;
}

/** How many instant signs there are: all must show, unless `logic` is "or". */
export function instantCount(signs: readonly Sign[]): number {
  return signs.filter((sign) => INSTANT.includes(sign.name)).length;
}
