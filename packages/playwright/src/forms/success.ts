import {
  expect,
  type FrameLocator,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import { Redactor } from "@spectarum/core";
import type { FormSpec, ResponseSpec, SuccessDef } from "@spectarum/ui";
import { successOf } from "@spectarum/ui/internal";
import type { FormOptions } from "./form-options.js";
import { explain, FormError, type Root, resolve, show } from "./locate.js";

/** The signs `acceptedBy` reads at once; a response is watched, a check is only run on success. */
export const INSTANT = ["text", "element", "url", "gone"] as const;

export function signName(success: SuccessDef, name: string): string {
  if (name === "text") return `text ${show(success.text as string | RegExp)}`;
  if (name === "url") return `URL ${show(success.url as string | RegExp)}`;
  if (name === "element") return `element ${(success.element ?? []).map(explain).join(" or ")}`;
  return `${(success.gone ?? []).map(explain).join(" and ")} going away`;
}

/** Whether the page is at `url`: a pattern, or a URL relative to the page as `toHaveURL` reads it. */
export function urlMatches(current: string, url: string | RegExp): boolean {
  if (typeof url !== "string") return url.test(current);
  try {
    return new URL(url, current).href === current;
  } catch {
    return false;
  }
}

/** The spec's success, with the request the options name when it names none. */
export function successFor(spec: FormSpec, options: FormOptions): SuccessDef {
  const base: SuccessDef = spec.success ?? (options.response ? {} : successOf(spec));
  const response = base.response ?? options.response;
  if (!response) return base;
  const path =
    typeof response.path === "string"
      ? fillParams(response.path, options.params ?? {})
      : response.path;
  return { ...base, response: { ...response, ...(path !== undefined && { path }) } };
}

/**
 * `/products/:id/edit` with `{ id: 42 }` → `/products/42/edit`. With `form`, a part without a
 * value is an error naming the form; without, it is kept, and matches any segment.
 */
export function fillParams(
  path: string,
  params: Readonly<Record<string, string | number>>,
  form?: string,
): string {
  return path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (part, name: string) => {
    const value = params[name];
    if (value !== undefined) return encodeURIComponent(String(value));
    if (form === undefined) return part;
    throw new FormError(
      `${form}: its url ${path} needs :${name}; pass params: { ${name}: … } to openForm.`,
    );
  });
}

function methodsOf(want: ResponseSpec): readonly string[] | undefined {
  if (want.method === undefined) return undefined;
  return (typeof want.method === "string" ? [want.method] : want.method).map((m) =>
    m.toUpperCase(),
  );
}

/** Whether a response answers the request `success.response` describes, whatever its status. */
export function sameRequest(response: Response, success: SuccessDef): boolean {
  return success.response !== undefined && requestMatches(response, success.response);
}

/** Whether a response answers the request `want` describes (method and path), whatever its status. */
export function requestMatches(response: Response, want: ResponseSpec): boolean {
  return requestIs(response.request().method(), response.url(), want);
}

/** Whether a request (its method and URL) is the one `want` describes. */
export function requestIs(method: string, href: string, want: ResponseSpec): boolean {
  const methods = methodsOf(want);
  if (methods && !methods.includes(method.toUpperCase())) return false;
  if (want.path === undefined) return true;
  const url = new URL(href);
  if (typeof want.path !== "string") return want.path.test(href);
  if (!want.path.includes(":")) return url.pathname === want.path;
  const pattern = want.path
    .split(/(:[A-Za-z_][A-Za-z0-9_]*)/)
    .map((part, i) => (i % 2 === 1 ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${pattern}$`).test(url.pathname);
}

export function describeRequest(want: ResponseSpec): string {
  return [methodsOf(want)?.join("|"), want.path === undefined ? undefined : String(want.path)]
    .filter(Boolean)
    .join(" ");
}

export function responseMatches(response: Response, success: SuccessDef): boolean {
  const want = success.response;
  if (!want || !sameRequest(response, success)) return false;
  const status = response.status();
  if (want.status === undefined) return status >= 200 && status < 300;
  return Array.isArray(want.status) ? want.status.includes(status) : want.status === status;
}

export function describeResponse(success: SuccessDef): string {
  const want = success.response ?? {};
  return [
    methodsOf(want)?.join("|"),
    want.path === undefined ? undefined : String(want.path),
    want.status === undefined ? "2xx" : String(want.status),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Where success can show: the form's iframe, when it has one, and the page around it. */
function docsOf(page: Page, frame: Page | FrameLocator | undefined): (Page | FrameLocator)[] {
  return frame === undefined || frame === page ? [page] : [frame, page];
}

/** Passes when any of the checks does, failing with the first one's error. */
async function either(checks: readonly (() => Promise<unknown>)[]): Promise<void> {
  if (checks.length === 1) {
    await (checks[0] as () => Promise<unknown>)();
    return;
  }
  try {
    await Promise.any(checks.map((check) => check()));
  } catch (error) {
    throw error instanceof AggregateError ? error.errors[0] : error;
  }
}

async function anyVisible(locators: readonly Locator[]): Promise<boolean> {
  for (const locator of locators) if (await locator.first().isVisible()) return true;
  return false;
}

/** The signs of success that can be read at once, and show now: in the form's frame or the page. */
export async function showing(
  page: Page,
  success: SuccessDef,
  frame?: Page | FrameLocator,
): Promise<string[]> {
  const docs = docsOf(page, frame);
  const names: string[] = [];
  const text = success.text;
  if (text !== undefined && (await anyVisible(docs.map((doc) => doc.getByText(text)))))
    names.push("text");
  const element = success.element;
  if (element) {
    const any = docs.map((doc) =>
      element.map((where) => resolve(doc, where)).reduce((a, b) => a.or(b)),
    );
    if (await anyVisible(any)) names.push("element");
  }
  if (success.url !== undefined && urlMatches(page.url(), success.url)) names.push("url");
  const gone = success.gone;
  if (gone) {
    const counts = await Promise.all(
      docs.flatMap((doc) => gone.map((where) => resolve(doc, where).count())),
    );
    if (counts.every((count) => count === 0)) names.push("gone");
  }
  return names;
}

/**
 * The spec's signs of success, each with a check that waits for it. The response sign hands the
 * response it got to `accept`.
 */
export function successSigns(
  page: Page,
  root: Root,
  success: SuccessDef,
  timeout: number,
  response: Promise<Response> | undefined,
  accept: (response: Response) => void,
  frame?: Page | FrameLocator,
) {
  const docs = docsOf(page, frame);
  const signs: { name: string; check: () => Promise<unknown> }[] = [];
  if (success.text !== undefined) {
    const text = success.text;
    signs.push({
      name: `text ${show(text)}`,
      check: () =>
        either(
          docs.map((doc) => () => expect(doc.getByText(text).first()).toBeVisible({ timeout })),
        ),
    });
  }
  if (success.element) {
    const element = success.element;
    signs.push({
      name: `element ${element.map(explain).join(" or ")}`,
      check: () =>
        either(
          docs.map((doc) => () => {
            const any = element.map((where) => resolve(doc, where)).reduce((a, b) => a.or(b));
            return expect(any.first()).toBeVisible({ timeout });
          }),
        ),
    });
  }
  if (success.gone) {
    const gone = success.gone;
    signs.push({
      name: `${gone.map(explain).join(" and ")} going away`,
      check: () =>
        Promise.all(
          docs.flatMap((doc) =>
            gone.map((where) => expect(resolve(doc, where)).toHaveCount(0, { timeout })),
          ),
        ),
    });
  }
  if (success.url !== undefined) {
    const url = success.url;
    signs.push({
      name: `URL ${show(url)}`,
      check: () => expect(page).toHaveURL(url, { timeout }),
    });
  }
  if (success.response) {
    signs.push({
      name: `a ${describeResponse(success)} response`,
      check: async () => {
        if (!response) throw new Error("submit() was not called, so no response was awaited.");
        accept(await response);
      },
    });
  }
  if (success.check) {
    const check = success.check;
    signs.push({ name: "the success check", check: async () => check(root) });
  }
  return signs;
}

/** The request the form sent, for a failure: what `success.response` describes, and its answer. */
export async function describeSent(
  want: ResponseSpec | undefined,
  submitted: boolean,
  sent: readonly Response[],
): Promise<string> {
  if (!want || !submitted) return "";
  const last = sent.at(-1);
  if (!last) return `\nRequest: no ${describeRequest(want)} request was sent.`;
  let body = "";
  try {
    // Masked by field name: the answer to a sign-in or sign-up may hold a token.
    body = new Redactor()
      .redactBody(await last.text())
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    // A redirect or a closed page has no body to read.
  }
  if (body.length > 300) body = `${body.slice(0, 300)}…`;
  return `\nRequest: ${last.request().method()} ${new URL(last.url()).pathname} returned ${last.status()}${body ? ` ${body}` : ""}`;
}
