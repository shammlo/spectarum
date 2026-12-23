import type { Locate, LocateFn } from "@spectarum/ui";
import { FormError, show, sleep, UnsupportedError } from "./errors.js";
import {
  byDescription,
  byId,
  byName,
  byText,
  checkable,
  editable,
  editableByText,
  type Platform,
  type TextMatch,
  textMatches,
} from "./selectors.js";

/** Where elements are looked for: the app's whole screen, or inside an element. */
export type Scope = WebdriverIO.Browser | WebdriverIO.Element;

/** One way to find an element, and how a failure names it. */
export interface Way {
  /** Shown in a failure: `id "email"`, `label /^Email$/i`. */
  readonly how: string;
  /** Every element this way finds, in order. */
  all(scope: Scope): Promise<WebdriverIO.Element[]>;
}

/** What one way found, for a failure. */
interface Tried {
  readonly how: string;
  readonly found: number;
}

/** The elements a WebdriverIO selector finds, never throwing. */
export async function query(scope: Scope, selector: string): Promise<WebdriverIO.Element[]> {
  try {
    const found = await scope.$$(selector);
    return Array.from(found as ArrayLike<WebdriverIO.Element>).filter(
      (element) => element?.elementId !== undefined,
    );
  } catch {
    return [];
  }
}

/** A way that tries WebdriverIO selectors in order and takes what the first one finds. */
export function selectorWay(how: string, selectors: readonly string[]): Way {
  return {
    how,
    async all(scope) {
      for (const selector of selectors) {
        const found = await query(scope, selector);
        if (found.length > 0) return found;
      }
      return [];
    },
  };
}

/** The element's box on the screen. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export async function rectOf(element: WebdriverIO.Element): Promise<Rect | undefined> {
  try {
    const [location, size] = await Promise.all([element.getLocation(), element.getSize()]);
    return { x: location.x, y: location.y, width: size.width, height: size.height };
  } catch {
    return undefined;
  }
}

/**
 * A control that follows a text on the screen: the nearest `target` at or below the first element
 * the anchor finds, as a field follows its label when the two are not linked.
 */
export function afterWay(how: string, anchor: readonly string[], target: string): Way {
  return {
    how,
    async all(scope) {
      let label: WebdriverIO.Element | undefined;
      for (const selector of anchor) {
        [label] = await query(scope, selector);
        if (label) break;
      }
      if (!label) return [];
      const at = await rectOf(label);
      if (!at) return [];
      const candidates = await query(scope, target);
      const below: { element: WebdriverIO.Element; distance: number }[] = [];
      for (const element of candidates) {
        const rect = await rectOf(element);
        if (!rect || rect.y + rect.height <= at.y) continue;
        below.push({ element, distance: rect.y - at.y + Math.abs(rect.x - at.x) / 10 });
      }
      return below.sort((a, b) => a.distance - b.distance).map(({ element }) => element);
    },
  };
}

/** Takes the `nth` element a way finds (`-1` the last). */
function nthWay(way: Way, nth: number): Way {
  return {
    how: `${way.how}, match ${nth}`,
    async all(scope) {
      const found = await way.all(scope);
      const element = nth === -1 ? found.at(-1) : found[nth];
      return element ? [element] : [];
    },
  };
}

/** Looks inside the first element `parent` finds. */
export function withinWay(way: Way, parent: Way): Way {
  return {
    how: `${way.how} inside ${parent.how}`,
    async all(scope) {
      const [inside] = await parent.all(scope);
      return inside ? way.all(inside) : [];
    },
  };
}

/** A locator function: what it returns, if anything. */
function fnWay(fn: LocateFn, how = "a locator function"): Way {
  return {
    how,
    async all(scope) {
      try {
        const element = (await (fn as (root: Scope) => unknown)(scope)) as
          | WebdriverIO.Element
          | undefined;
        if (!element?.elementId) return [];
        return [element];
      } catch {
        return [];
      }
    },
  };
}

/** The roles a locate can name, and the controls each is on a phone. */
const ROLES = new Set(["button", "textbox", "checkbox", "switch", "radio", "text"]);

/** One locate from a spec as a way to find the element on a phone. */
export function wayOf(locate: Locate | LocateFn, platform: Platform, at: string): Way {
  if (typeof locate === "function") return fnWay(locate);
  const exact = locate.exact ?? false;
  let way: Way;
  if ("testId" in locate) {
    way = selectorWay(`id ${JSON.stringify(locate.testId)}`, byId(locate.testId, platform));
  } else if ("label" in locate) {
    way = selectorWay(`label ${show(locate.label)}`, [
      editableByText(locate.label, platform, exact),
      byDescription(locate.label, platform, exact),
    ]);
  } else if ("placeholder" in locate) {
    way = selectorWay(`placeholder ${show(locate.placeholder)}`, [
      editableByText(locate.placeholder, platform, exact),
    ]);
  } else if ("text" in locate) {
    way = selectorWay(`text ${show(locate.text)}`, [byText(locate.text, platform, exact)]);
  } else if ("title" in locate || "altText" in locate) {
    const name = "title" in locate ? locate.title : locate.altText;
    way = selectorWay(`accessibility label ${show(name)}`, [byDescription(name, platform, exact)]);
  } else if ("selector" in locate) {
    way = selectorWay(`selector ${JSON.stringify(locate.selector)}`, [locate.selector]);
  } else if ("attribute" in locate) {
    const xpath =
      locate.value === undefined
        ? `//*[@${locate.attribute}]`
        : `//*[@${locate.attribute}=${JSON.stringify(locate.value)}]`;
    way = selectorWay(`attribute ${xpath}`, [xpath]);
  } else {
    way = roleWay(locate.role, locate.name, platform, exact, at);
  }
  if (locate.within !== undefined) {
    const parent =
      typeof locate.within === "string"
        ? selectorWay(`selector ${JSON.stringify(locate.within)}`, [locate.within])
        : wayOf(locate.within, platform, `${at}.within`);
    way = withinWay(way, parent);
  }
  return locate.nth === undefined ? way : nthWay(way, locate.nth);
}

function roleWay(
  role: string,
  name: string | RegExp | undefined,
  platform: Platform,
  exact: boolean,
  at: string,
): Way {
  if (!ROLES.has(role)) {
    throw new UnsupportedError(
      `${at}: role "${role}" has no meaning in a mobile app; find it by testId, label, text or a selector.`,
    );
  }
  const how = `role ${role}${name === undefined ? "" : ` named ${show(name)}`}`;
  if (role === "textbox") {
    return selectorWay(how, [
      name === undefined ? editable(platform) : editableByText(name, platform, exact),
      ...(name === undefined ? [] : [byDescription(name, platform, exact)]),
    ]);
  }
  if (name === undefined) {
    if (role === "checkbox" || role === "switch" || role === "radio") {
      return selectorWay(how, [checkable(platform)]);
    }
    throw new UnsupportedError(`${at}: role "${role}" needs a name in a mobile app.`);
  }
  return selectorWay(how, byName(name, platform, exact));
}

/** How long `find` waits between tries, in milliseconds. */
const POLL = 250;

/**
 * Scrolls the screen one step to look for what is not on it, and says whether it may have moved
 * (`false` once there is nowhere left to scroll).
 */
export type Scroll = () => Promise<boolean>;

/**
 * The element the first way that finds one finds: one shown on the screen if it finds several,
 * else the first. Ways are tried in order, again and again until `timeout`; a failure lists every
 * way tried. A real device reports only what is on the screen, so with `scroll`, once two looks in
 * a row found nothing, each further look first scrolls a step.
 */
export async function find(
  scope: Scope,
  ways: readonly Way[],
  what: string,
  timeout: number,
  scroll?: Scroll,
): Promise<{ element: WebdriverIO.Element; way: Way }> {
  const deadline = Date.now() + timeout;
  let misses = 0;
  let scrolling = scroll !== undefined;
  for (;;) {
    const tried: Tried[] = [];
    for (const way of ways) {
      const found = await way.all(scope);
      for (const element of found) {
        if (await isShown(element)) return { element, way };
      }
      // The first way that finds the element wins, even off the screen: the fill scrolls to it.
      const [first] = found;
      if (first) return { element: first, way };
      tried.push({ how: way.how, found: 0 });
    }
    if (Date.now() >= deadline) {
      throw new FormError(`${what}: not found within ${timeout} ms. Ways tried:\n${list(tried)}`);
    }
    // The first miss may be a screen still drawing: scroll only once it missed twice.
    if (scrolling && ++misses >= 2) {
      scrolling = await (scroll as Scroll)();
      if (scrolling) continue;
    }
    await sleep(POLL);
  }
}

/** Every way, and what it found, as lines of a failure. */
function list(tried: readonly Tried[]): string {
  return tried.map((t) => `  - ${t.how}: ${t.found === 0 ? "nothing" : t.found}`).join("\n");
}

/** Hides the on-screen keyboard if it shows, so it covers nothing. */
export async function hideKeyboard(driver: WebdriverIO.Browser): Promise<void> {
  try {
    if (await driver.isKeyboardShown()) await driver.hideKeyboard();
  } catch {
    // No keyboard, or a driver that cannot tell: nothing to hide.
  }
}

/** Whether an element is on the screen, never throwing. */
export async function isShown(element: WebdriverIO.Element): Promise<boolean> {
  try {
    return await element.isDisplayed();
  } catch {
    return false;
  }
}

/** The first element shown on the screen that any way finds now, without waiting. */
export async function shownNow(
  scope: Scope,
  ways: readonly Way[],
): Promise<WebdriverIO.Element | undefined> {
  for (const way of ways) {
    for (const element of await way.all(scope)) {
      if (await isShown(element)) return element;
    }
  }
  return undefined;
}

/**
 * Whether an Android toast shows a text now. UiAutomator2 keeps a toast apart from the app's
 * views, where only an XPath finds it (a UiSelector never does), for the seconds it shows.
 */
export async function toastWith(
  driver: WebdriverIO.Browser,
  text: TextMatch,
): Promise<string | undefined> {
  for (const toast of await query(driver, '//*[@class="android.widget.Toast"]')) {
    try {
      const shown = (await toast.getText()).trim();
      if (textMatches(shown, text)) return shown;
    } catch {
      // It went away as it was read.
    }
  }
  return undefined;
}

/**
 * An element's class: `android.widget.EditText`, `XCUIElementTypeTextField`. Read from its
 * `class` attribute (iOS: `type`), never from `getTagName()`, which UiAutomator2 answers with
 * the content description.
 */
export async function classOf(element: WebdriverIO.Element, platform: Platform): Promise<string> {
  try {
    return (await element.getAttribute(platform === "ios" ? "type" : "class")) ?? "";
  } catch {
    return "";
  }
}

/**
 * Taps a text field that does not have the focus yet. Flutter takes text from the accessibility
 * layer only into the field that has the focus, and ignores it otherwise.
 *
 * The keyboard the tap opens can cover the field, in an app that draws edge to edge and does not
 * scroll it into view. UiAutomator2 then no longer finds it, so the keyboard is hidden again: the
 * field keeps the focus.
 */
export async function focus(
  driver: WebdriverIO.Browser,
  field: WebdriverIO.Element,
): Promise<void> {
  let focused: string | null = null;
  try {
    focused = await field.getAttribute("focused");
  } catch {
    // An element that cannot say: tap it.
  }
  if (focused === "true") return;
  await field.click();
  if (!(await stillFound(driver, field))) await hideKeyboard(driver);
}

/**
 * Whether an element found earlier is still on the screen: its own selector finds it, or, for a
 * text field found by the hint it no longer shows, it is one of the screen's text fields. Asking
 * a covered or scrolled away element itself, as `isShown` does, makes UiAutomator2 look for it for
 * ten seconds before it gives up.
 */
export async function stillFound(
  driver: WebdriverIO.Browser,
  element: WebdriverIO.Element,
): Promise<boolean> {
  if (typeof element.selector !== "string") return isShown(element);
  for (const selector of [element.selector, editable(driver.isIOS ? "ios" : "android")]) {
    const found = await query(driver, selector);
    if (found.some(({ elementId }) => elementId === element.elementId)) return true;
  }
  return false;
}
