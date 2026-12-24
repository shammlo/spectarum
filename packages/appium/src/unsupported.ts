import type { FormSpec } from "@spectarum/ui";
import { UnsupportedError } from "./errors.js";
import { selectorWay, type Way, wayOf } from "./find.js";
import type { Platform } from "./selectors.js";
import { SUPPORTED_KINDS } from "./strategies.js";

/**
 * The spec's own `scope`, as a way to find the form, or `undefined`. formSpec scopes a form that
 * opens from a button to the dialog it opens; on a phone the form is the screen the button leads
 * to, so that default means nothing here. A string is a WebdriverIO selector (`"~signup"`).
 */
export function scopeWay(spec: FormSpec, platform: Platform): Way | undefined {
  const scope = spec.scope;
  if (scope === undefined) return undefined;
  const dialog =
    spec.open !== undefined &&
    typeof scope === "object" &&
    "role" in scope &&
    scope.role === "dialog" &&
    Object.keys(scope).length === 1;
  if (dialog) return undefined;
  return typeof scope === "string"
    ? selectorWay(`the form ${JSON.stringify(scope)}`, [scope])
    : wayOf(scope, platform, "scope");
}

/**
 * Everything in a spec this package cannot do on a phone, each naming its option: a web spec
 * that uses them runs on Playwright, and a copy without them runs here.
 */
export function unsupportedIn(spec: FormSpec): string[] {
  const problems: string[] = [];
  const success = spec.success;
  if (success?.url !== undefined) {
    problems.push(
      "success.url: an app has no URL to check; show success with text, element, gone or check.",
    );
  }
  if (success?.response !== undefined) {
    problems.push(
      "success.response: Appium does not see the app's requests; show success with text, element, gone or check.",
    );
  }
  if (spec.frame !== undefined) problems.push("frame: an app has no iframes.");
  if (spec.readyResponse !== undefined) {
    problems.push("readyResponse: Appium does not see the app's requests; use ready.");
  }
  if (spec.open?.row !== undefined) problems.push("open.row: tables are not supported on mobile.");
  if (spec.open?.menu !== undefined) problems.push("open.menu: not supported on mobile.");
  if (spec.submit?.press !== undefined) {
    problems.push("submit.press: tap the submit button instead (submit.name or submit.locate).");
  }
  if (spec.action !== undefined) {
    problems.push("action: forms bound to a resource action are not supported on mobile yet.");
  }
  for (const [key, def] of Object.entries(spec.fields)) {
    if (!SUPPORTED_KINDS.has(def.kind)) {
      problems.push(
        `fields.${key}: ${def.kind} fields are not supported on mobile yet (supported: ${[...SUPPORTED_KINDS].join(", ")}); fill it with a custom fill(), or leave it out of this spec.`,
      );
    }
    if (def.container !== undefined) {
      problems.push(`fields.${key}.container: not supported on mobile; give its error with error.`);
    }
    if (def.choice !== undefined) problems.push(`fields.${key}.choice: not supported on mobile.`);
  }
  // A custom fill can fill any kind.
  return problems.filter(
    (problem) =>
      !Object.entries(spec.fields).some(
        ([key, def]) =>
          def.fill !== undefined && problem.startsWith(`fields.${key}: ${def.kind} fields`),
      ),
  );
}

/** Throws an `UnsupportedError` naming every option a spec uses that a phone cannot do. */
export function checkSupported(spec: FormSpec, where: string): void {
  const problems = unsupportedIn(spec);
  if (problems.length === 0) return;
  throw new UnsupportedError(
    `${where}: not supported by @spectarum/appium:${problems.length === 1 ? ` ${problems[0]}` : `\n  - ${problems.join("\n  - ")}`}`,
  );
}
