/**
 * Runner adapters register their types here, so locator functions, custom fills and value
 * functions are typed for the runner in use. `@spectarum/playwright` registers:
 * `{ control: Locator; root: Page | FrameLocator | Locator; context: { page: Page; api: … } }`.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by runner adapters.
export interface Register {}

/** A located element: a `Locator` on Playwright. */
export type Control = Register extends { readonly control: infer C } ? C : unknown;

/** Where locators start: the form, or the page or frame it is in. */
export type Root = Register extends { readonly root: infer R } ? R : unknown;

/** What a runner adds to the context of value and option functions, e.g. `page` and `api`. */
export type RunnerContext = Register extends { readonly context: infer X } ? X : unknown;

/** Finds an element with the runner's own API: `(form) => form.locator(".v-select").nth(1)`. */
export type LocateFn = (root: Root) => Control;

interface LocateOptions {
  /** Which match to take when several do, from 0. Without it, more than one match is an error. */
  readonly nth?: number;
  /** Match the name or text exactly, case and all. Defaults to Playwright's: a substring, any case. */
  readonly exact?: boolean;
  /** Look only inside this element: a CSS selector, or another locate. */
  readonly within?: string | Locate;
}

/**
 * One way to find an element, as data, mirroring Playwright's locators. Exactly one of `role`,
 * `label`, `placeholder`, `testId`, `text`, `title`, `altText`, `selector` or `attribute`.
 *
 * @example
 * { role: "textbox", name: "First Name *" }
 * { placeholder: "you@example.com" }
 * { selector: ".v-input--email input" }    // CSS, or "xpath=…"
 * { attribute: "data-qa", value: "email" } // [data-qa="email"]
 */
export type Locate = LocateOptions &
  (
    | { readonly role: string; readonly name?: string | RegExp }
    | { readonly label: string | RegExp }
    | { readonly placeholder: string | RegExp }
    | { readonly testId: string }
    | { readonly text: string | RegExp }
    | { readonly title: string | RegExp }
    | { readonly altText: string | RegExp }
    | { readonly selector: string }
    | { readonly attribute: string; readonly value?: string }
  );

/**
 * Where an element is: a CSS selector, a locate, a locator function, or a list of them tried in
 * order until one finds the element.
 */
export type Where = string | Locate | LocateFn | readonly (string | Locate | LocateFn)[];

const KINDS = [
  "role",
  "label",
  "placeholder",
  "testId",
  "text",
  "title",
  "altText",
  "selector",
  "attribute",
] as const;
const OPTIONS = new Set(["nth", "exact", "within", "name", "value"]);

/** `Where` as a list of locates and functions; a string becomes `{ selector }`. */
export function toLocates(where: Where, path = "locate"): readonly (Locate | LocateFn)[] {
  const list = (Array.isArray(where) ? where : [where]) as readonly (string | Locate | LocateFn)[];
  if (list.length === 0) throw new TypeError(`${path}: give at least one way to find it.`);
  return Object.freeze(
    list.map((item, i) => {
      const at = Array.isArray(where) ? `${path}[${i}]` : path;
      if (typeof item === "function") return item;
      if (typeof item === "string") return Object.freeze({ selector: checkSelector(item, at) });
      checkLocate(item, at);
      return Object.freeze({ ...item });
    }),
  );
}

function checkSelector(selector: string, at: string): string {
  if (selector.trim() === "") throw new TypeError(`${at}: the selector is empty.`);
  return selector;
}

function checkLocate(locate: Locate, at: string): void {
  if (typeof locate !== "object" || locate === null) {
    throw new TypeError(
      `${at}: expected a selector, a locate such as { role: "button" }, or a function.`,
    );
  }
  const kinds = KINDS.filter((kind) => kind in locate);
  if (kinds.length !== 1) {
    throw new TypeError(
      `${at}: a locate has exactly one of ${KINDS.join(", ")}; got ${kinds.length === 0 ? "none" : kinds.join(" and ")}.`,
    );
  }
  const unknown = Object.keys(locate).filter(
    (key) => !OPTIONS.has(key) && !kinds.includes(key as never),
  );
  if (unknown.length > 0) {
    throw new TypeError(
      `${at}: unknown ${unknown.length === 1 ? "key" : "keys"} ${unknown.join(", ")}.`,
    );
  }
  if (locate.nth !== undefined && !(Number.isInteger(locate.nth) && locate.nth >= -1)) {
    throw new RangeError(`${at}: nth is a whole number from 0 (or -1 for the last).`);
  }
  if (locate.within !== undefined && typeof locate.within !== "string") {
    checkLocate(locate.within, `${at}.within`);
  }
}
