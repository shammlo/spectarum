import type { FieldDef, FieldValue, OptionRef } from "@spectarum/ui";
import { namePattern } from "@spectarum/ui/internal";
import { fillDate } from "./dates.js";
import { FormError, NotTypedError, show, sleep, UnsupportedError } from "./errors.js";
import { textOf } from "./field-errors.js";
import { fillFile } from "./files.js";
import { classOf, find, focus, isShown, query, rectOf, type Scroll, type Way } from "./find.js";
import {
  byName,
  byText,
  checkable,
  editable,
  type Platform,
  type TextMatch,
  textMatches,
} from "./selectors.js";
import { optionText, optionWays } from "./strategies.js";

/** What filling a field needs besides its control and value. */
export interface FillContext {
  readonly key: string;
  readonly def: FieldDef;
  readonly driver: WebdriverIO.Browser;
  readonly platform: Platform;
  readonly timeout: number;
  /** Every field's value in this fill. */
  readonly values: Readonly<Record<string, FieldValue>>;
  /** The typed API client, for custom fills. */
  readonly api: unknown;
  /** How the field itself is found: a radio's group, to look for its options inside. */
  readonly group: Way;
  /** Scrolls to an option below or above the screen. */
  readonly scroll?: Scroll;
}

const TOGGLES = new Set(["checkbox", "switch"]);

/** Date and time fields: a text field to type in, or a control that opens a picker. */
export const DATES = new Set(["date", "time", "datetime"]);

/** Fills a control with a value, the way its kind is filled on a phone. */
export async function fill(
  control: WebdriverIO.Element,
  value: FieldValue,
  context: FillContext,
): Promise<void> {
  const { def, key } = context;
  if (def.fill) {
    await def.fill(control as never, value, {
      key,
      values: context.values,
      driver: context.driver,
      api: context.api,
    } as never);
    return;
  }
  if (TOGGLES.has(def.kind)) return toggle(control, value, context);
  if (def.kind === "radio") return choose(value, context);
  if (def.kind === "select") return pick(control, value, context);
  if (def.kind === "multiselect") return chooseMany(control, value, context);
  if (def.kind === "file") {
    await reveal(control);
    return fillFile(control, value, context);
  }
  if (DATES.has(def.kind)) {
    await reveal(control);
    return fillDate(
      control,
      value,
      context,
      (field, text) => typeText(field, text, context),
      (field) => textFieldOf(field, context.platform),
    );
  }
  return typeText(control, value, context);
}

/** Scrolls a control into view when it is off the screen, as in a long scroll view. */
export async function reveal(control: WebdriverIO.Element): Promise<void> {
  if (await isShown(control)) return;
  try {
    await control.scrollIntoView();
  } catch {
    // Not every driver scrolls native views; the tap that follows says if it is unreachable.
  }
}

async function typeText(
  control: WebdriverIO.Element,
  value: FieldValue,
  context: FillContext,
): Promise<void> {
  const { def, key, driver } = context;
  if (value !== null && typeof value !== "string" && typeof value !== "number") {
    throw new FormError(`${key}: a ${def.kind} field takes text, got ${show(value)}.`);
  }
  await reveal(control);
  control = await editTarget(control, context.platform);
  const text = value === null ? "" : String(value);
  if (def.input === "type") {
    await control.click();
    if (def.clear) await control.clearValue();
    if (text === "") return;
    await driver.keys(text.split(""));
    await expectTyped(control, key);
    return;
  }
  // Flutter takes text from the accessibility layer only into the field that has the focus, and
  // ignores it otherwise: tap the field first.
  await focus(driver, control);
  if (text === "") {
    await control.clearValue();
    return;
  }
  if (def.clear) await control.setValue(text);
  else await control.addValue(text);
  await expectTyped(control, key);
}

/**
 * Fails when a field stays empty after text was typed into it: the form would then be submitted
 * without the value, and its "required" error could pass for the error a case expects. Only an
 * empty field fails, as an app may format or shorten what is typed.
 */
async function expectTyped(field: WebdriverIO.Element, key: string): Promise<void> {
  for (let waited = 0; ; waited += 100) {
    // A field that cannot be read, or that moved on once filled, is given the benefit.
    if ((await textIn(field)) !== "") return;
    if (waited >= 2000) throw new NotTypedError(key);
    await sleep(100);
  }
}

const TEXT_CLASSES = new Set([
  "android.widget.EditText",
  "XCUIElementTypeTextField",
  "XCUIElementTypeSecureTextField",
  "XCUIElementTypeTextView",
]);

/**
 * The text field to type in: the element itself, or the one inside it, when the identifier sits
 * on a wrapper (Flutter's Semantics(container: true) around a column with the field in it).
 */
async function editTarget(
  control: WebdriverIO.Element,
  platform: Platform,
): Promise<WebdriverIO.Element> {
  const tag = await classOf(control, platform);
  if (tag === "" || TEXT_CLASSES.has(tag)) return control;
  const [inside] = await query(control, editable(platform));
  return inside ?? control;
}

/** The text field a control is or holds, or `undefined` for a control that is neither. */
async function textFieldOf(
  control: WebdriverIO.Element,
  platform: Platform,
): Promise<WebdriverIO.Element | undefined> {
  if (TEXT_CLASSES.has(await classOf(control, platform))) return control;
  const [inside] = await query(control, editable(platform));
  return inside;
}

/**
 * The control that holds the checked state: the element itself, the switch inside it, or the one
 * around it (a radio found by its text, which React Native puts in a child of the checkable view).
 */
async function checkTarget(
  control: WebdriverIO.Element,
  platform: Platform,
  driver: WebdriverIO.Browser,
): Promise<WebdriverIO.Element> {
  if (platform === "android") {
    const own = await attribute(control, "checkable");
    if (own === "true") return control;
  } else if ((await attribute(control, "type")) === "XCUIElementTypeSwitch") {
    return control;
  }
  const [inside] = await query(control, checkable(platform));
  return inside ?? (await around(control, platform, driver)) ?? control;
}

/** The smallest checkable control on the screen whose box holds the element's. */
async function around(
  element: WebdriverIO.Element,
  platform: Platform,
  driver: WebdriverIO.Browser,
): Promise<WebdriverIO.Element | undefined> {
  const box = await rectOf(element);
  if (!box) return undefined;
  let best: { element: WebdriverIO.Element; area: number } | undefined;
  for (const candidate of await query(driver, checkable(platform))) {
    const r = await rectOf(candidate);
    if (
      !r ||
      r.x > box.x ||
      r.y > box.y ||
      r.x + r.width < box.x + box.width ||
      r.y + r.height < box.y + box.height
    ) {
      continue;
    }
    const area = r.width * r.height;
    if (!best || area < best.area) best = { element: candidate, area };
  }
  return best?.element;
}

async function attribute(element: WebdriverIO.Element, name: string): Promise<string | null> {
  try {
    return await element.getAttribute(name);
  } catch {
    return null;
  }
}

/** Whether a checkbox, switch or radio button is checked now. */
export async function isChecked(
  element: WebdriverIO.Element,
  platform: Platform,
): Promise<boolean> {
  if (platform === "android") {
    if ((await attribute(element, "checked")) === "true") return true;
    return (await attribute(element, "selected")) === "true";
  }
  const value = await attribute(element, "value");
  return value === "1" || value === "true";
}

async function toggle(
  control: WebdriverIO.Element,
  value: FieldValue,
  { def, key, platform, driver }: FillContext,
): Promise<void> {
  if (value !== null && typeof value !== "boolean") {
    throw new FormError(`${key}: a ${def.kind} takes true or false, got ${show(value)}.`);
  }
  const want = value === true;
  await reveal(control);
  const target = await checkTarget(control, platform, driver);
  if ((await isChecked(target, platform)) === want) return;
  await target.click();
  for (let waited = 0; waited < 2000; waited += 100) {
    if ((await isChecked(target, platform)) === want) return;
    await sleep(100);
  }
  throw new FormError(
    `${key}: tapping the ${def.kind} did not ${want ? "check" : "uncheck"} it; it reads as ${want ? "unchecked" : "checked"}.`,
  );
}

/** The option a value names: one for a radio or a select, each one of a multiselect's list. */
function optionsIn(key: string, value: Exclude<FieldValue, null>, kind = "radio"): OptionRef {
  if (typeof value === "boolean" || typeof value === "number") {
    throw new FormError(`${key}: a ${kind} takes one of its options, got ${show(value)}.`);
  }
  if (Array.isArray(value)) {
    throw new FormError(`${key}: a ${kind} takes one option, got ${show(value)}.`);
  }
  if (typeof value === "object" && ("name" in value || value instanceof URL)) {
    throw new UnsupportedError(`${key}: a ${kind} takes one of its options, got a file or URL.`);
  }
  return value as OptionRef;
}

async function choose(value: FieldValue, context: FillContext): Promise<void> {
  const { key, def, driver, platform, timeout, group, scroll } = context;
  // No option: a radio cannot be cleared by tapping, so it is left as it is.
  if (value === null) return;
  const text = optionText(key, def, optionsIn(key, value));
  const { element } = await find(
    driver,
    optionWays(key, text, platform, group),
    `${key} › option ${show(text)}`,
    timeout,
    scroll,
  );
  await reveal(element);
  await element.click();
}

/** The options a multiselect lists in its spec, each as the text to find it by. */
function listedOptions(key: string, def: FieldDef): TextMatch[] {
  if (!Array.isArray(def.options)) {
    throw new UnsupportedError(
      `fields.${key}: a multiselect on a phone needs its options listed in the spec (multiselect().options(["Email", "SMS"])), so each can be found and unticked.`,
    );
  }
  return (def.options as readonly OptionRef[]).map((option) => optionText(key, def, option));
}

/**
 * Ticks the options a multiselect's value names and unticks the others: checkboxes or chips on
 * the screen, found by the id `<field>-<option>`, else their text. When no option shows, the
 * control is tapped to open its list, and the list's OK or Done is tapped once it is set.
 */
async function chooseMany(
  control: WebdriverIO.Element,
  value: FieldValue,
  context: FillContext,
): Promise<void> {
  const { key, def, driver, platform, timeout, group, scroll } = context;
  const values = value === null ? [] : value;
  if (!Array.isArray(values)) {
    throw new FormError(`${key}: a multiselect takes a list of its options, got ${show(value)}.`);
  }
  const wanted = new Set(
    values.map((one) => String(optionText(key, def, optionsIn(key, one, "multiselect")))),
  );
  const listed = listedOptions(key, def);
  let opened = false;
  for (const text of listed) {
    const ways = optionWays(key, text, platform, opened ? undefined : group);
    let element: WebdriverIO.Element;
    try {
      ({ element } = await find(
        driver,
        ways,
        `${key} › option ${show(text)}`,
        opened ? timeout : Math.min(timeout, 1000),
        scroll,
      ));
    } catch (error) {
      // No option on the screen: the control opens a list of them.
      if (opened || text !== listed[0]) throw error;
      await reveal(control);
      await control.click();
      opened = true;
      ({ element } = await find(
        driver,
        optionWays(key, text, platform, undefined),
        `${key} › option ${show(text)}`,
        timeout,
        scroll,
      ));
    }
    await reveal(element);
    const target = await checkTarget(element, platform, driver);
    const want = wanted.has(String(text));
    if ((await isChecked(target, platform)) === want) continue;
    await target.click();
    let set = false;
    for (let waited = 0; waited < 2000 && !set; waited += 100) {
      set = (await isChecked(target, platform)) === want;
      if (!set) await sleep(100);
    }
    if (!set) {
      throw new FormError(
        `${key}: tapping the option ${show(text)} did not ${want ? "tick" : "untick"} it.`,
      );
    }
  }
  if (!opened) return;
  for (const selector of [
    'android=new UiSelector().resourceIdMatches("android:id/button1")',
    ...byName(/^(OK|Done)$/i, platform, false),
  ]) {
    const [done] = await query(driver, selector);
    if (!done) continue;
    await done.click();
    return;
  }
}

/**
 * The text a text field holds now: `""` while it shows its hint, `undefined` when it cannot be
 * read. The field's own text field, when its identifier sits on a wrapper.
 */
export async function heldText(
  control: WebdriverIO.Element,
  platform: Platform,
): Promise<string | undefined> {
  return textIn(await editTarget(control, platform));
}

/** The text a text field holds: `""` while it shows its hint, `undefined` when it cannot be read. */
async function textIn(field: WebdriverIO.Element): Promise<string | undefined> {
  if ((await attribute(field, "showing-hint")) === "true") return "";
  try {
    return await field.getText();
  } catch {
    return undefined;
  }
}

/**
 * Chooses an option of a select: taps the control to open its list, taps the option (by its id
 * `<field>-<option>`, else its text, scrolling the list if need be), and waits for the control to
 * show it. An option already shown is left as it is, and `null` leaves the select alone.
 */
async function pick(
  control: WebdriverIO.Element,
  value: FieldValue,
  context: FillContext,
): Promise<void> {
  const { key, def, driver, platform, timeout, scroll } = context;
  if (value === null) return;
  const text = optionText(key, def, optionsIn(key, value, "select"));
  const pattern = typeof text === "string" ? namePattern(text) : text;
  if (await showsChoice(control, pattern, platform)) return;
  await reveal(control);
  await control.click();
  const { element } = await find(
    driver,
    optionWays(key, text, platform, undefined),
    `${key} › option ${show(text)}`,
    timeout,
    scroll,
  );
  await element.click();
  for (let waited = 0; waited < 2000; waited += 100) {
    if (await showsChoice(control, pattern, platform)) return;
    await sleep(100);
  }
  throw new FormError(
    `${key}: tapped the option ${show(text)}, but the select shows ${show(await choiceTexts(control, platform))}.`,
  );
}

/** The texts a select's control shows, its own and its children's, line by line. */
export async function choiceTexts(
  control: WebdriverIO.Element,
  platform: Platform,
): Promise<string[]> {
  const texts = [await textOf(control)];
  for (const child of await query(control, byText(/\S/, platform))) {
    texts.push(await textOf(child));
  }
  return texts
    .flatMap((text) => text.split("\n"))
    .map((text) => text.trim())
    .filter((text) => text !== "");
}

async function showsChoice(
  control: WebdriverIO.Element,
  pattern: TextMatch,
  platform: Platform,
): Promise<boolean> {
  try {
    return (await choiceTexts(control, platform)).some((text) => textMatches(text, pattern));
  } catch {
    return false;
  }
}

/** What a field holds now: whether it is checked, and its text or chosen option. */
export interface Held {
  readonly checked?: boolean;
  readonly texts: readonly string[];
}

/** Reads what a field holds now, to tell whether another field's `when` condition holds. */
export async function currentValue(
  control: WebdriverIO.Element,
  context: Omit<FillContext, "values" | "api">,
): Promise<Held> {
  const { def, platform, driver, key, group } = context;
  if (TOGGLES.has(def.kind)) {
    const target = await checkTarget(control, platform, driver);
    return { checked: await isChecked(target, platform), texts: [] };
  }
  if (def.kind === "select") return { texts: await choiceTexts(control, platform) };
  if (DATES.has(def.kind)) {
    const field = await textFieldOf(control, platform);
    if (!field) return { texts: await choiceTexts(control, platform) };
    control = field;
  }
  if (def.kind === "radio" || def.kind === "multiselect") {
    const listed = Array.isArray(def.options) ? (def.options as readonly OptionRef[]) : [];
    const texts: string[] = [];
    for (const option of listed) {
      const text = optionText(key, def, option);
      for (const way of optionWays(key, text, platform, group)) {
        const [element] = await way.all(driver);
        if (!element) continue;
        const target = await checkTarget(element, platform, driver);
        if (await isChecked(target, platform)) texts.push(String(text));
        break;
      }
    }
    return { texts };
  }
  // An empty Android text field reads as its hint.
  if ((await attribute(control, "showing-hint")) === "true") return { texts: [""] };
  try {
    return { texts: [await control.getText()] };
  } catch {
    return { texts: [] };
  }
}
