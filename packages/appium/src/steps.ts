import type { Locate } from "@spectarum/ui";
import { reveal } from "./controls.js";
import { FIELD_TIMEOUT, scroller } from "./driver.js";
import { find, wayOf } from "./find.js";

/** What to look for on the screen: its identifier, or a locate such as `{ text: "Account" }`. */
export type Target = string | Locate;

/**
 * Waits up to 20 seconds for something to show in the app, scrolling to it, and gives its WebdriverIO
 * element. A string is an identifier, as a field's key is: React Native's `testID`, Flutter's
 * `Semantics(identifier:)`, or an Android resource id. To tap it or read it, use `tap` or `textOf`.
 *
 * @example
 * const photo = await shown(driver, "product-photo");
 * await photo.longPress();
 */
export async function shown(
  driver: WebdriverIO.Browser,
  target: Target,
): Promise<WebdriverIO.Element> {
  const platform = driver.isIOS ? "ios" : "android";
  const locate = typeof target === "string" ? { testId: target } : target;
  const { element } = await find(
    driver,
    [wayOf(locate, platform, "shown")],
    "the screen",
    FIELD_TIMEOUT,
    scroller(driver, platform),
  );
  await reveal(element);
  return element;
}

/**
 * Taps something in the app, once it shows: a tab, a button, a row. For the way to a form or a
 * list, in a suite's `beforeOpen`, and for cases written by hand.
 *
 * @example
 * formSuite(signUpForm, { app, beforeOpen: (driver) => tap(driver, "tab-account") });
 */
export async function tap(driver: WebdriverIO.Browser, target: Target): Promise<void> {
  await (await shown(driver, target)).click();
}

/**
 * Reads the text something shows in the app, once it shows.
 *
 * @example
 * expect(await textOf(driver, "total")).toBe("$24.50");
 */
export async function textOf(driver: WebdriverIO.Browser, target: Target): Promise<string> {
  return (await shown(driver, target)).getText();
}
