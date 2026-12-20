import type { FrameLocator, Locator, Page } from "@playwright/test";
import type { DeniedDef, Locate, LocateFn } from "@spectarum/ui";

/** Where locators start: the page, a frame, or the form inside them. */
export type Root = Page | FrameLocator | Locator;

type AriaRole = Parameters<Page["getByRole"]>[0];

/** A form step failed; the message says which field, what was tried and what was found. */
export class FormError extends Error {
  /** Always `"FormError"`. */
  override readonly name: string = "FormError";
}

/** Where a form's page content is: the page, or the iframe its spec's `frame` names. */
export function frameDoc(page: Page, frame: Locate | undefined): Page | FrameLocator {
  return frame === undefined ? page : resolve(page, frame).contentFrame();
}

/** A locate as a Playwright locator, from `root`. */
export function resolve(root: Root, where: Locate | LocateFn): Locator {
  if (typeof where === "function") return where(root) as Locator;
  const base: Root =
    where.within === undefined
      ? root
      : resolve(root, typeof where.within === "string" ? { selector: where.within } : where.within);
  const exact = where.exact === undefined ? {} : { exact: where.exact };
  let found: Locator;
  if ("role" in where) {
    const name = where.name === undefined ? {} : { name: where.name };
    found = base.getByRole(where.role as AriaRole, { ...name, ...exact });
  } else if ("label" in where) found = base.getByLabel(where.label, exact);
  else if ("placeholder" in where) found = base.getByPlaceholder(where.placeholder, exact);
  else if ("testId" in where) found = base.getByTestId(where.testId);
  else if ("text" in where) found = base.getByText(where.text, exact);
  else if ("title" in where) found = base.getByTitle(where.title, exact);
  else if ("altText" in where) found = base.getByAltText(where.altText, exact);
  else if ("selector" in where) found = base.locator(where.selector);
  else {
    const value = where.value === undefined ? "" : `=${JSON.stringify(where.value)}`;
    found = base.locator(`[${where.attribute}${value}]`);
  }
  if (where.nth === undefined) return found;
  return where.nth === -1 ? found.last() : found.nth(where.nth);
}

/** How a locate reads in a message: `getByRole("textbox", { name: /^\s*Name\s*$/i })`. */
export function explain(where: Locate | LocateFn): string {
  if (typeof where === "function") return "a locator function";
  const text = (value: unknown) =>
    value instanceof RegExp ? String(value) : JSON.stringify(value);
  const exact = where.exact === undefined ? "" : `, exact: ${where.exact}`;
  let call: string;
  if ("role" in where) {
    const name = where.name === undefined ? "" : `name: ${text(where.name)}`;
    const options = [name, exact.slice(2)].filter(Boolean).join(", ");
    call = `getByRole(${text(where.role)}${options ? `, { ${options} }` : ""})`;
  } else if ("label" in where) call = `getByLabel(${text(where.label)}${exact})`;
  else if ("placeholder" in where) call = `getByPlaceholder(${text(where.placeholder)}${exact})`;
  else if ("testId" in where) call = `getByTestId(${text(where.testId)})`;
  else if ("text" in where) call = `getByText(${text(where.text)}${exact})`;
  else if ("title" in where) call = `getByTitle(${text(where.title)}${exact})`;
  else if ("altText" in where) call = `getByAltText(${text(where.altText)}${exact})`;
  else if ("selector" in where) call = `locator(${text(where.selector)})`;
  else {
    const value = where.value === undefined ? "" : `=${JSON.stringify(where.value)}`;
    call = `locator(${text(`[${where.attribute}${value}]`)})`;
  }
  const within =
    where.within === undefined
      ? ""
      : ` inside ${typeof where.within === "string" ? `locator(${text(where.within)})` : explain(where.within)}`;
  const nth = where.nth === undefined ? "" : `.nth(${where.nth})`;
  return `${call}${nth}${within}`;
}

/** Roles of elements a user fills or picks with. */
const CONTROL_ROLES = [
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "slider",
  "spinbutton",
  "checkbox",
  "switch",
  "radiogroup",
];

/** Whether an element is a form control: a native one, or one with a control's role. */
function isControl(el: Element, roles: readonly string[]): boolean {
  if (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return true;
  return roles.includes(el.getAttribute("role") ?? "");
}

/** What one way of finding an element found. */
export interface Tried {
  readonly how: string;
  readonly count: number;
}

/**
 * The element the first strategy finds exactly once (or once among the visible matches), waiting
 * up to `timeout` for it to appear. Throws a `FormError` listing every strategy and its count.
 */
export async function find(
  root: Root,
  strategies: readonly (Locate | LocateFn)[],
  what: string,
  timeout: number,
): Promise<Locator> {
  const deadline = Date.now() + timeout;
  let tried: Tried[] = [];
  for (;;) {
    tried = [];
    for (const strategy of strategies) {
      const located = resolve(root, strategy);
      const count = await located.count();
      if (count === 1) return located;
      if (count > 1) {
        // One control among hidden matches. Pinned by position now: a filter would be re-read
        // later, when opening a popup may have made another match visible. A match inside
        // aria-hidden is hidden too: the native input a component library keeps for the form
        // (Base UI, Radix) is 1px and counts as visible, but no user reaches it.
        const shown: number[] = [];
        for (let i = 0; i < count; i++) {
          const item = located.nth(i);
          const reachable = await item.evaluate((el) => !el.closest('[aria-hidden="true"]'));
          if (reachable && (await item.isVisible())) shown.push(i);
        }
        if (shown.length === 1) return located.nth(shown[0] as number);
        // A label that names a control and the element around it (a kit's slider is labelled
        // on its root and on its thumb's input): the control is what a user fills.
        const controls: number[] = [];
        for (const i of shown) {
          if (await located.nth(i).evaluate(isControl, CONTROL_ROLES)) controls.push(i);
        }
        if (controls.length === 1) return located.nth(controls[0] as number);
      }
      tried.push({ how: explain(strategy), count });
    }
    if (Date.now() >= deadline) break;
    await sleep(100);
  }
  throw new FormError(
    `${what}: not found within ${timeout} ms. Tried:\n${tried
      .map(
        ({ how, count }) =>
          `  - ${how}: ${count === 0 ? "nothing" : `${count} elements, give nth or a narrower locate`}`,
      )
      .join("\n")}`,
  );
}

/**
 * Waits for a spec's `ready` element: the page has loaded. With `denied`, the refusal counts too,
 * so a refused user's page does not wait out the timeout.
 */
export async function waitReady(
  page: Page,
  ready: readonly (Locate | LocateFn)[] | undefined,
  what: string,
  timeout: number,
  denied?: DeniedDef,
): Promise<void> {
  if (!ready || ready.length === 0) return;
  const any = (where: readonly (Locate | LocateFn)[]) =>
    where.map((item) => resolve(page, item)).reduce((all, next) => all.or(next));
  let settled = any(ready);
  if (denied?.text !== undefined) settled = settled.or(page.getByText(denied.text));
  if (denied && denied.element.length > 0) settled = settled.or(any(denied.element));
  const waits = [settled.first().waitFor({ state: "visible", timeout })];
  if (denied?.url !== undefined) waits.push(page.waitForURL(denied.url, { timeout }));
  try {
    await Promise.any(waits);
  } catch {
    throw new FormError(
      `${what}: the page was not ready within ${timeout} ms: ${ready.map(explain).join(", or ")} never showed.`,
    );
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * Brings a record's row into view: when it is not on the page (another page of the table), the
 * value is typed in the page's search box, the one a data table usually has.
 */
export async function showRow(page: Page, row: Locator, value: string, timeout: number) {
  const soon = Math.min(timeout, 1500);
  if (await row.first().isVisible()) return;
  try {
    await row.first().waitFor({ state: "visible", timeout: soon });
    return;
  } catch {
    // Not on this page of the table: search for it.
  }
  const search = page.getByRole("searchbox");
  if ((await search.count()) === 1) {
    await search.fill(value);
    await row.first().waitFor({ state: "visible", timeout });
    return;
  }
  // No search box: a page that lists every record shows one made after it opened once reloaded.
  await page.reload();
  try {
    await row.first().waitFor({ state: "visible", timeout });
  } catch {
    throw new FormError(
      `the row with "${value}" is not on the page, even after a reload, and there is no single search box to find it with.`,
    );
  }
}

/** A value as it reads in a message. */
export function show(value: unknown): string {
  if (value instanceof File)
    return `a file ${value.name} (${value.type || "no type"}, ${value.size} bytes)`;
  if (value instanceof URL) return value.href;
  if (value instanceof RegExp) return String(value);
  if (Array.isArray(value)) return `[${value.map(show).join(", ")}]`;
  if (typeof value === "string" && value.length > 60)
    return `${JSON.stringify(value.slice(0, 40))}… (${value.length} characters)`;
  return typeof value === "object" && value !== null
    ? JSON.stringify(value, (_, v) => (v instanceof RegExp ? String(v) : v))
    : JSON.stringify(value);
}

/** The first line of an error's message, for a one-line reason. */
export function firstLine(error: unknown): string {
  return (
    String((error as Error)?.message ?? error)
      .split("\n")
      .find((line) => line.trim() !== "") ?? ""
  );
}
