import type { CaseContext, RegisteredResources } from "@spectarum/core";
import { isSensitiveKey, REDACTED } from "@spectarum/core";
import type { FakerLike } from "@spectarum/data";
import type {
  ConditionValue,
  Constraint,
  FieldDef,
  FieldValue,
  FormSpec,
  OptionRef,
  SuccessDef,
} from "@spectarum/ui";
import { brokenConstraint, formValues, matched } from "@spectarum/ui/internal";
import { currentValue, fill, heldText, reveal } from "./controls.js";
import { FormAcceptedError, FormError, firstLine, show, sleep } from "./errors.js";
import { type FieldErrorReport, type NearText, readErrors, shows } from "./field-errors.js";
import {
  find,
  hideKeyboard,
  query,
  type Scroll,
  shownNow,
  stillFound,
  type Way,
  wayOf,
  withinWay,
} from "./find.js";
import { screenTexts } from "./screen.js";
import { type Platform, scrollable, type TextMatch } from "./selectors.js";
import {
  errorWays,
  fieldWays,
  labelOf,
  missingErrorHint,
  missingFieldHint,
  openWays,
  optionText,
  submitWays,
} from "./strategies.js";
import { instantCount, type Sign, showing, signsOf, successOf, waitFor } from "./success.js";
import { checkSupported, scopeWay } from "./unsupported.js";

/** The typed API client a case has, as `value` and `options` functions get it. */
export type FormApi = CaseContext<RegisteredResources>["api"];

/** What `openForm` takes: the values to fill, timeouts, and the context value functions get. */
export interface FormOptions {
  /** The same seed fills the same values. Defaults to `"spectarum"`. */
  readonly seed?: string | number;
  /** Makes run-unique values; pass `run.unique` in a test. */
  readonly unique?: (label?: string) => string;
  /**
   * The faker for fields with a `faker` generator. Defaults to `@faker-js/faker` when it is
   * installed; `false` never loads it.
   */
  readonly faker?: FakerLike | false;
  /** Milliseconds to wait for each field, unless the spec or the field says otherwise. Defaults to 20000. */
  readonly timeout?: number;
  /** Values `fill()` uses for these fields instead of generating them; `set` still wins. */
  readonly values?: Readonly<Record<string, FieldValue>>;
  /** The typed API client, for `value` and `options` functions that read from the API. */
  readonly api?: FormApi;
  /**
   * The app's platform. Defaults to what the session says (`driver.isIOS`). iOS selectors are
   * written but not yet tested.
   */
  readonly platform?: Platform;
}

/** What filling did, field by field: reported with a failure. */
export interface FilledField {
  /** The field's key. */
  readonly field: string;
  /** What was filled, or meant to be. */
  readonly value: FieldValue;
  /** `false` when its `when` condition did not hold, so it was left alone. */
  readonly filled: boolean;
}

/** Kinds filled by typing, which need no tap. */
const TYPED = new Set([
  "text",
  "email",
  "password",
  "phone",
  "url",
  "search",
  "textarea",
  "number",
]);

/**
 * Not public. The forms that showed a sign of success after their last submit: `expectAccepted`
 * saw one, or `expectRejected` failed because one showed. `formSuite` deletes a created record
 * only for these.
 */
export const acceptedForms = new WeakSet<FormDriver>();

/** Not public. Runs as `submit()` starts, before the tap: `formSuite` notes what exists then. */
export const beforeSubmit = new WeakMap<FormDriver, () => Promise<void>>();

/** How many steps a lookup scrolls each way before it stops scrolling. */
const MAX_SCROLLS = 8;

/**
 * Scrolls the app's scroll view a step at a time: down (towards later content) first, then back
 * up, then not at all. Android only: UiAutomator2's `mobile: scrollGesture` says when the view
 * can scroll no further. On iOS, which is untested, it does nothing.
 */
export function scroller(
  driver: WebdriverIO.Browser,
  platform: Platform,
  first: "down" | "up" = "down",
): Scroll {
  const order = first === "down" ? (["down", "up"] as const) : (["up", "down"] as const);
  let turn = 0;
  let steps = 0;
  return async () => {
    if (platform !== "android" || turn >= order.length) return false;
    const [area] = await query(driver, scrollable(platform));
    if (!area) return false;
    let more: unknown;
    try {
      more = await driver.execute("mobile: scrollGesture", {
        elementId: area.elementId,
        direction: order[turn],
        percent: 0.6,
      });
    } catch {
      return false;
    }
    if (more !== true || ++steps >= MAX_SCROLLS) {
      // At the end that way: this step may still have moved, so look once more, then turn.
      turn++;
      steps = 0;
    }
    return true;
  };
}

/** Apps answer slower than pages: a field gets 20 s by default. */
export const FIELD_TIMEOUT = 20_000;
const SUCCESS_TIMEOUT = 15_000;
const ERROR_TIMEOUT = 5000;

/**
 * Finds a form on the app's screen from its spec and returns a driver to fill, submit and check
 * it. The app must be on the screen that shows the form, or on one with the button the spec's
 * `open` names. The spec's `url` is not used: an app has none.
 *
 * @example
 * const driver = await remote({ capabilities });
 * const form = await openForm(driver, signupForm, { seed: 1 });
 * await form.fill({ plan: "Team" });
 * await form.submit();
 * await form.expectAccepted();
 */
export async function openForm(
  driver: WebdriverIO.Browser,
  spec: FormSpec,
  options: FormOptions = {},
): Promise<FormDriver> {
  checkSupported(spec, spec.name);
  const platform = options.platform ?? (driver.isIOS ? "ios" : "android");
  const timeout = spec.timeout ?? options.timeout ?? FIELD_TIMEOUT;
  if (spec.open) {
    const { element } = await find(
      driver,
      openWays(spec, platform),
      `${spec.name} › open`,
      timeout,
      scroller(driver, platform),
    );
    await reveal(element);
    await element.click();
  }
  if (spec.ready) {
    const ways = spec.ready.map((locate, i) => wayOf(locate, platform, `ready[${i}]`));
    await find(driver, ways, `${spec.name} › ready`, timeout);
  }
  const form = new FormDriver(driver, spec, { ...options, platform });
  // Without `ready`, the form may not be drawn yet: it is noted once its first field is found.
  if (spec.ready) await form.remember();
  return form;
}

/**
 * An opened form in an app: fills its fields, submits it, and checks the errors and success it
 * shows. `openForm` makes one.
 */
export class FormDriver {
  /** How the form shows it accepted a submission: the spec's `success`, else the id `success`. */
  readonly success: SuccessDef;
  /** The platform the app runs on. */
  readonly platform: Platform;
  private filled: FilledField[] = [];
  private readonly signs: Sign[];
  /** The signs of success that already showed before submitting, so they prove nothing. */
  private before = new Set<string>();
  /** Texts on the screen when the form opened: labels and hints, never an error. */
  private shownAtOpen = new Set<string>();
  private remembered = false;
  /** Each field's control as `fill()` found it: a field found by its hint is not found again. */
  private controls = new Map<string, WebdriverIO.Element>();

  constructor(
    /** The WebdriverIO session the app runs in. */
    readonly driver: WebdriverIO.Browser,
    /** The spec the form follows. */
    readonly spec: FormSpec,
    private readonly options: FormOptions = {},
  ) {
    this.platform = options.platform ?? (driver.isIOS ? "ios" : "android");
    this.success = successOf(spec);
    this.signs = signsOf(driver, this.success, this.platform);
  }

  /**
   * Notes what the screen shows before anything is filled, so the "text near the field" rule
   * never takes it for an error. Runs on its own once the first field is found, or as `openForm`
   * returns when the spec has `ready`.
   */
  async remember(): Promise<void> {
    this.remembered = true;
    try {
      this.shownAtOpen = new Set(screenTexts(await this.driver.getPageSource()).map((t) => t.text));
    } catch {
      this.shownAtOpen = new Set();
    }
  }

  /** The fields as filled so far, with the value each was given. */
  get values(): readonly FilledField[] {
    return this.filled;
  }

  /**
   * What a text-like field holds now, or `undefined` for a field that is not one or cannot be
   * read: to see whether it took the value typed into it, as a field with a maximum length may
   * not.
   */
  async heldValue(key: string): Promise<string | undefined> {
    const def = this.def(key);
    if (!TYPED.has(def.kind)) return undefined;
    const control = this.controls.get(key) ?? (await this.field(key));
    return heldText(control, this.platform);
  }

  /**
   * What each filled field shows now, by its key: its text, the chosen options, or `checked`.
   * Passwords and files are left out, and so is a field that cannot be found again, such as one
   * known only by the hint it showed while empty.
   */
  async held(): Promise<ReadonlyMap<string, string>> {
    const held = new Map<string, string>();
    for (const { field, filled } of this.filled) {
      const def = this.def(field);
      if (!filled || def.kind === "password" || def.kind === "file") continue;
      try {
        await hideKeyboard(this.driver);
        const { element } = await find(
          this.driver,
          this.inForm(fieldWays(field, def, this.platform)),
          `${this.spec.name} › ${field}`,
          Math.min(this.timeoutOf(field), 3000),
          scroller(this.driver, this.platform),
        );
        const now = await currentValue(element, {
          key: field,
          def,
          driver: this.driver,
          platform: this.platform,
          timeout: this.timeoutOf(field),
          group: this.groupWay(field, def),
        });
        const shown = now.checked === undefined ? now.texts.join(", ") : String(now.checked);
        held.set(field, shown);
      } catch {
        // Not on the screen, or gone while it was read.
      }
    }
    return held;
  }

  /** The control of the field `key`, found by its rules; fails with every way it tried when none matches. */
  async field(key: string): Promise<WebdriverIO.Element> {
    const def = this.def(key);
    try {
      // An open keyboard shrinks the screen, and a real device reports only what is on it.
      await hideKeyboard(this.driver);
      const { element } = await find(
        this.driver,
        this.inForm(fieldWays(key, def, this.platform)),
        `${this.spec.name} › ${key}`,
        this.timeoutOf(key),
        scroller(this.driver, this.platform),
      );
      return element;
    } catch (error) {
      if (error instanceof FormError && def.locate === undefined) {
        error.message += missingFieldHint(key);
      }
      throw error;
    }
  }

  /**
   * Fills every field in order with a valid value, or the value `set` gives. A field whose `when`
   * condition does not hold on the screen is left alone. Hides the keyboard when done.
   */
  async fill(set: Readonly<Record<string, FieldValue>> = {}): Promise<readonly FilledField[]> {
    for (const key of Object.keys(set)) this.def(key);
    const api = this.options.api ?? noApi(this.spec.name);
    const values = await formValues(this.spec, {
      seed: this.options.seed ?? "spectarum",
      ...(this.options.unique && { unique: this.options.unique }),
      ...(this.options.faker !== undefined && { faker: this.options.faker }),
      context: { driver: this.driver, api } as never,
    });
    this.filled = [];
    const given = this.options.values ?? {};
    const chosen: Record<string, FieldValue> = {};
    for (const key of Object.keys(this.spec.fields)) {
      chosen[key] =
        key in set
          ? (set[key] as FieldValue)
          : key in given
            ? (given[key] as FieldValue)
            : (values[key] as FieldValue);
    }
    const all = matched(this.spec, chosen, new Set([...Object.keys(set), ...Object.keys(given)]));
    for (const [key, def] of Object.entries(this.spec.fields)) {
      const value = all[key] as FieldValue;
      if (def.when && !(await this.holds(key))) {
        this.filled.push({ field: key, value, filled: false });
        continue;
      }
      // Hides the keyboard a text field opened, which covers or pushes off what comes next.
      const control = await this.field(key);
      this.controls.set(key, control);
      if (!this.remembered) await this.remember();
      try {
        await def.beforeFill?.(control as never, value);
        await fill(control, value, {
          key,
          def,
          driver: this.driver,
          platform: this.platform,
          timeout: this.timeoutOf(key),
          values: all,
          api,
          group: this.groupWay(key, def),
          scroll: scroller(this.driver, this.platform),
        });
        await def.afterFill?.(control as never, value);
      } catch (error) {
        if (error instanceof FormError) {
          error.message = `${this.spec.name} › ${error.message}`;
          throw error;
        }
        throw new FormError(
          `${this.spec.name} › ${key}: filling ${shownValue(key, def, value)} failed: ${(error as Error).message}`,
        );
      }
      this.filled.push({ field: key, value, filled: true });
    }
    await hideKeyboard(this.driver);
    return this.filled;
  }

  /** Taps the form's submit button, after hiding the keyboard that may cover it. */
  async submit(): Promise<void> {
    acceptedForms.delete(this);
    await beforeSubmit.get(this)?.();
    this.before = new Set(await showing(this.signs));
    await hideKeyboard(this.driver);
    const timeout =
      this.spec.submit?.timeout ?? this.spec.timeout ?? this.options.timeout ?? FIELD_TIMEOUT;
    const { element } = await find(
      this.driver,
      this.inForm(submitWays(this.spec, this.platform)),
      `${this.spec.name} › submit`,
      timeout,
      scroller(this.driver, this.platform),
    );
    await reveal(element);
    await element.click();
  }

  /** Waits for the spec's signs of success: all of them, or one with `logic: "or"`. */
  async expectAccepted(): Promise<void> {
    const timeout = this.success.timeout ?? SUCCESS_TIMEOUT;
    const checks = this.signs.map((sign) => waitFor(sign, timeout));
    if (this.success.logic === "or") {
      try {
        await Promise.any(checks);
        acceptedForms.add(this);
        return;
      } catch (error) {
        const reasons = (error as AggregateError).errors.map(
          (reason, i) => `  - ${this.signs[i]?.label}: ${firstLine(reason)}`,
        );
        throw new FormError(
          `${this.spec.name}: the form was not accepted; no sign of success showed:\n${reasons.join("\n")}${await this.fieldErrorsText()}${this.filledText()}`,
        );
      }
    }
    const results = await Promise.allSettled(checks);
    if (results.every((result) => result.status === "fulfilled")) {
      acceptedForms.add(this);
      return;
    }
    const lines = results.map((result, i) =>
      result.status === "fulfilled"
        ? `  ✓ ${this.signs[i]?.label}`
        : `  ✗ ${this.signs[i]?.label}: ${firstLine(result.reason)}`,
    );
    throw new FormError(
      `${this.spec.name}: the form was not accepted; every sign of success must show:\n${lines.join("\n")}${await this.fieldErrorsText()}${this.filledText()}`,
    );
  }

  /** Reads a field's error now, by every rule, without waiting. */
  async errorOf(key: string, message?: TextMatch): Promise<FieldErrorReport> {
    const def = this.def(key);
    if (!this.remembered) await this.remember();
    let control: WebdriverIO.Element | undefined;
    try {
      // One look, no waiting: after a submit the field may be gone with the screen it was on.
      ({ element: control } = await find(
        this.driver,
        this.inForm(fieldWays(key, def, this.platform)),
        `${this.spec.name} › ${key}`,
        0,
      ));
    } catch {
      // A field found by the hint it showed while empty: the control filled is still the one.
      const known = this.controls.get(key);
      control = known && (await stillFound(this.driver, known)) ? known : undefined;
    }
    const filled = this.filled.find((item) => item.field === key);
    const near: NearText = {
      before: this.shownAtOpen,
      parts: this.parts(),
      value: typeof filled?.value === "string" ? filled.value : undefined,
      message,
    };
    return readErrors(
      this.driver,
      key,
      def,
      this.inForm(errorWays(key, def, this.platform)),
      control,
      near,
    );
  }

  /**
   * Waits for a field to show an error. With `message`, the error must contain it (a string, any
   * case) or match it (a RegExp). Without one, the message the spec gives for the broken
   * constraint, else the field's `message`, else any error.
   */
  async expectError(
    key: string,
    message?: TextMatch,
    timeout = ERROR_TIMEOUT,
    constraint?: Constraint,
  ): Promise<FieldErrorReport> {
    const want = this.expected(key, message, constraint);
    const deadline = Date.now() + timeout;
    const scroll = scroller(this.driver, this.platform, "up");
    for (;;) {
      const report = await this.errorOf(key, want);
      if (shows(report, want)) return report;
      if (Date.now() >= deadline) throw this.noError(key, want, report);
      if (!(await this.towards(key, scroll))) await sleep(250);
    }
  }

  /**
   * After submitting an invalid value: waits for the field's error, as `expectError` does, and
   * fails with a `FormAcceptedError` if a sign of success shows instead that was not there before
   * submitting.
   */
  async expectRejected(
    key: string,
    message?: TextMatch,
    timeout = ERROR_TIMEOUT,
    constraint?: Constraint,
  ): Promise<FieldErrorReport> {
    const want = this.expected(key, message, constraint);
    const deadline = Date.now() + timeout;
    const scroll = scroller(this.driver, this.platform, "up");
    for (;;) {
      const accepted = await this.acceptedBy();
      if (accepted) {
        acceptedForms.add(this);
        throw this.wronglyAccepted(key, want, accepted);
      }
      const report = await this.errorOf(key, want);
      if (shows(report, want)) return report;
      if (Date.now() >= deadline) throw this.noError(key, want, report);
      if (!(await this.towards(key, scroll))) await sleep(250);
    }
  }

  /**
   * Scrolls a step towards a field that is not on the screen, as after tapping a submit button
   * below it, so its error can be read. Says whether it scrolled.
   */
  private async towards(key: string, scroll: Scroll): Promise<boolean> {
    const ways = this.inForm(fieldWays(key, this.def(key), this.platform));
    if ((await shownNow(this.driver, ways)) !== undefined) return false;
    return scroll();
  }

  /** The texts that are parts of the form, never its errors: labels, options, the button. */
  private parts(): TextMatch[] {
    const parts: TextMatch[] = [];
    for (const [key, def] of Object.entries(this.spec.fields)) {
      parts.push(labelOf(key, def));
      const choices = def.kind === "radio" || def.kind === "select" || def.kind === "multiselect";
      if (choices && Array.isArray(def.options)) {
        for (const option of def.options as readonly OptionRef[]) {
          try {
            parts.push(optionText(key, def, option));
          } catch {
            // An option the spec does not name by text.
          }
        }
      }
    }
    if (this.spec.submit?.name !== undefined) parts.push(this.spec.submit.name);
    return parts;
  }

  /** What error a field should show: the message given, else the spec's for the value filled. */
  private expected(
    key: string,
    message: TextMatch | undefined,
    constraint?: Constraint,
  ): TextMatch | undefined {
    const def = this.def(key);
    const filled = this.filled.find((item) => item.field === key);
    const broken = constraint ?? (filled ? brokenConstraint(def, filled.value) : undefined);
    return message ?? (broken ? def.messages[broken] : undefined) ?? def.message;
  }

  /**
   * How the form shows it accepted what was submitted, by a sign that was not there before the
   * submit, or `undefined` while it has not.
   */
  async acceptedBy(): Promise<string | undefined> {
    const count = instantCount(this.signs);
    if (count === 0) return undefined;
    const now = await showing(this.signs);
    const fresh = now.filter((name) => !this.before.has(name));
    const held = fresh.length > 0 && (this.success.logic === "or" || now.length === count);
    if (!held) return undefined;
    const labels = this.signs.filter((sign) => fresh.includes(sign.name)).map((s) => s.label);
    return `${labels.join(" and ")} showed`;
  }

  private noError(key: string, message: TextMatch | undefined, report: FieldErrorReport) {
    const value = this.filled.find((item) => item.field === key);
    const expected = message === undefined ? "an error" : `an error ${show(message)}`;
    const rules = report.readings
      .map(
        (r) =>
          `  - ${r.rule}: ${r.found ? `found ${r.text ? JSON.stringify(r.text) : "(no text)"}` : "nothing"}`,
      )
      .join("\n");
    // No error at all, and none under its id: say how to give it one.
    const hint = this.def(key).error === undefined && !report.found ? missingErrorHint(key) : "";
    return new FormError(
      `${this.spec.name} › ${key}: expected ${expected}${value ? ` after filling ${this.shown(value)}` : ""}. Rules tried:\n${rules}${hint}`,
    );
  }

  private wronglyAccepted(key: string, message: TextMatch | undefined, how: string) {
    const value = this.filled.find((item) => item.field === key);
    const expected = message === undefined ? "an error" : `an error ${show(message)}`;
    return new FormAcceptedError(
      `${this.spec.name} › ${key}: expected ${expected}${value ? ` after filling ${this.shown(value)}` : ""}, but the form accepted it: ${how}.${this.filledText()}`,
    );
  }

  /** The errors fields show now, for a failure: often why a form was not accepted. */
  private async fieldErrorsText(): Promise<string> {
    const shown: string[] = [];
    for (const item of this.filled) {
      if (!item.filled) continue;
      try {
        const report = await this.errorOf(item.field);
        if (report.found) {
          shown.push(
            `  - ${item.field}: ${report.text ? JSON.stringify(report.text) : "(no text)"}`,
          );
        }
      } catch {
        // A field that is gone (the app moved on) has no error to report.
      }
    }
    return shown.length > 0 ? `\nFields showing an error:\n${shown.join("\n")}` : "";
  }

  private def(key: string): FieldDef {
    const def = this.spec.fields[key];
    if (!def) {
      throw new FormError(
        `${this.spec.name}: no field "${key}" (fields: ${Object.keys(this.spec.fields).join(", ")}).`,
      );
    }
    return def;
  }

  private timeoutOf(key: string): number {
    return (
      this.spec.fields[key]?.timeout ?? this.spec.timeout ?? this.options.timeout ?? FIELD_TIMEOUT
    );
  }

  /**
   * Ways that look only inside the spec's `scope`, when it has one: the fields, their errors and
   * the submit button of one form on a screen that shows several. A select's list and a date
   * picker open over the screen, outside it, and success shows anywhere.
   */
  private inForm(ways: readonly Way[]): readonly Way[] {
    if (this.scope === undefined) this.scope = scopeWay(this.spec, this.platform) ?? null;
    const scope = this.scope;
    return scope === null ? ways : ways.map((way) => withinWay(way, scope));
  }

  private scope: Way | null | undefined;

  /** How a radio's group is found, to look for its options inside it. */
  private groupWay(key: string, def: FieldDef): Way {
    const ways = this.inForm(fieldWays(key, def, this.platform));
    return ways.length === 1
      ? (ways[0] as Way)
      : {
          how: ways.map((w) => w.how).join(" or "),
          async all(scope) {
            for (const way of ways) {
              const found = await way.all(scope);
              if (found.length > 0) return found;
            }
            return [];
          },
        };
  }

  /** Whether a field's condition holds on the screen now. */
  private async holds(key: string): Promise<boolean> {
    const condition = this.def(key).when;
    if (!condition) return true;
    const filled = this.filled.find((item) => item.field === condition.field);
    if (filled && !filled.filled) return false;
    const other = this.def(condition.field);
    const control = await this.field(condition.field);
    const now = await currentValue(control, {
      key: condition.field,
      def: other,
      driver: this.driver,
      platform: this.platform,
      timeout: this.timeoutOf(condition.field),
      group: this.groupWay(condition.field, other),
    });
    const holds = (value: ConditionValue) => {
      if (typeof value === "boolean") return now.checked === value;
      const wanted = String(value).trim().toLowerCase();
      return now.texts.some((text) => text.trim().toLowerCase() === wanted);
    };
    const hasValue = now.checked === true || now.texts.some((text) => text.trim() !== "");
    if ("is" in condition) return holds(condition.is);
    if ("not" in condition) return !holds(condition.not);
    if ("in" in condition) return condition.in.some(holds);
    if ("filled" in condition) return hasValue;
    return !hasValue;
  }

  private filledText(): string {
    if (this.filled.length === 0) return "";
    return `\nFilled:\n${this.filled.map((item) => `  - ${item.field}: ${item.filled ? this.shown(item) : "(not shown, left alone)"}`).join("\n")}`;
  }

  private shown(item: FilledField): string {
    return shownValue(item.field, this.spec.fields[item.field], item.value);
  }
}

/** A value as a failure shows it; a password, or a field named like a credential, is masked. */
function shownValue(key: string, def: FieldDef | undefined, value: FieldValue): string {
  const secret =
    def?.kind === "password" || isSensitiveKey(key) || isSensitiveKey(def?.property ?? "");
  return secret && value !== null && value !== "" ? REDACTED : show(value);
}

/** Stands in for `api` when the form has none, and says so when a function reads it. */
function noApi(form: string): FormApi {
  return new Proxy({} as FormApi, {
    get(_, name) {
      if (name === "then" || typeof name === "symbol") return undefined;
      throw new FormError(
        `${form}: a value or options function used api.${name}, and this form has no api: run it in formSuite, or pass api to openForm.`,
      );
    },
  });
}
