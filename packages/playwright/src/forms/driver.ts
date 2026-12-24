import type { FrameLocator, Locator, Page, Response } from "@playwright/test";
import {
  type ConditionValue,
  type Constraint,
  type FieldValue,
  type FormSpec,
  fieldStrategies,
  type SuccessDef,
  submitStrategies,
} from "@spectarum/ui";
import { brokenConstraint, formValues, matched } from "@spectarum/ui/internal";
import { currentValue, fill, reported } from "./controls.js";
import { type FieldErrorReport, readErrors, shows, VALIDITY } from "./errors.js";
import {
  ERROR_TIMEOUT,
  FIELD_TIMEOUT,
  type FilledField,
  type FormOptions,
  noApi,
  SUCCESS_TIMEOUT,
  shownValue,
} from "./form-options.js";
import {
  explain,
  FormError,
  find,
  firstLine,
  frameDoc,
  type Root,
  resolve,
  show,
  showRow,
  sleep,
} from "./locate.js";
import { openPage } from "./page-load.js";
import {
  describeSent,
  fillParams,
  INSTANT,
  responseMatches,
  sameRequest,
  showing,
  signName,
  successFor,
  successSigns,
} from "./success.js";

/**
 * Opens a form from its spec and returns a driver to fill, submit and check it.
 *
 * @example
 * const form = await openForm(page, signupForm, { seed: 1 });
 * await form.fill({ plan: "Team" });
 * await form.submit();
 * await form.expectAccepted();
 */
export async function openForm(
  page: Page,
  spec: FormSpec,
  options: FormOptions = {},
): Promise<FormDriver> {
  if (spec.url !== undefined && options.navigate !== false) {
    const url = fillParams(spec.url, options.params ?? {}, spec.name);
    await openPage(page, url, spec, spec.name, spec.timeout ?? options.timeout ?? FIELD_TIMEOUT);
    await options.afterLoad?.(page);
  }
  if (spec.open) await openBehind(page, spec, options);
  if (spec.frame) await frameShows(page, spec, options);
  return new FormDriver(page, spec, options);
}

/** Waits for the iframe a form is in, so a missing frame fails as one, not as a missing field. */
async function frameShows(page: Page, spec: FormSpec, options: FormOptions): Promise<void> {
  const frame = spec.frame as NonNullable<FormSpec["frame"]>;
  const timeout = spec.timeout ?? options.timeout ?? FIELD_TIMEOUT;
  try {
    await resolve(page, frame).waitFor({ state: "attached", timeout });
  } catch {
    throw new FormError(
      `${spec.name} › frame: no iframe ${explain(frame)} on the page within ${timeout} ms.`,
    );
  }
}

/** Clicks what opens a form behind a button (in its record's row, for `open.row`). */
async function openBehind(page: Page, spec: FormSpec, options: FormOptions): Promise<void> {
  const open = spec.open as NonNullable<FormSpec["open"]>;
  const timeout = spec.timeout ?? options.timeout ?? FIELD_TIMEOUT;
  let root: Root = page;
  if (open.row !== undefined) {
    const value = options.record?.[open.row];
    if (typeof value !== "string" && typeof value !== "number") {
      throw new FormError(
        `${spec.name} › open: the form opens from a row, found by its record's ${open.row}, and the record has ${options.record ? `no ${open.row}` : "not been given (pass record)"}.`,
      );
    }
    root = page.getByRole("row").filter({ hasText: String(value) });
    await showRow(page, root as Locator, String(value), timeout);
  }
  if (open.menu !== undefined) {
    const menu = await find(
      root,
      [{ role: "button", name: open.menu }],
      `${spec.name} › open menu`,
      timeout,
    );
    await menu.click({ timeout });
    root = page;
  }
  const strategies = open.locate ?? [
    {
      role: open.menu === undefined ? "button" : "menuitem",
      ...(open.name !== undefined && { name: open.name }),
    },
  ];
  const button = await find(root, strategies, `${spec.name} › open`, timeout);
  await button.click({ timeout });
  if (spec.scope !== undefined) {
    const scope = typeof spec.scope === "string" ? { selector: spec.scope } : spec.scope;
    await resolve(frameDoc(page, spec.frame), scope).first().waitFor({ state: "visible", timeout });
  }
}

/** An invalid value was accepted: the form created a record or showed success. */
export class FormAcceptedError extends FormError {
  /** Always `"FormAcceptedError"`. */
  override readonly name: string = "FormAcceptedError";
}

/** An opened form: fills its fields, submits it, and checks the errors and success it shows. `openForm` makes one. */
export class FormDriver {
  /** Where the form's fields are: the page or the form's iframe, or the form `scope` names in it. */
  readonly root: Root;
  /** The form's document: the iframe the spec's `frame` names, or the page. */
  readonly frame: Page | FrameLocator;
  /** How the form shows it accepted a submission: the spec's `success`, with `response` added. */
  readonly success: SuccessDef;
  private filled: FilledField[] = [];
  private lastControl: Locator | undefined;
  private response: Promise<Response> | undefined;
  private accepted: Response | undefined;
  /** Responses to the request `success.response` describes, whatever their status, since submit. */
  private sent: Response[] = [];
  private submitted = false;
  /** The signs of success that already showed before submitting, so they prove nothing. */
  private before = new Set<string>();

  constructor(
    /** The page the form is on. */
    readonly page: Page,
    /** The spec the form follows. */
    readonly spec: FormSpec,
    private readonly options: FormOptions = {},
  ) {
    this.frame = frameDoc(page, spec.frame);
    this.root =
      spec.scope === undefined
        ? this.frame
        : resolve(
            this.frame,
            typeof spec.scope === "string" ? { selector: spec.scope } : spec.scope,
          );
    this.success = successFor(spec, options);
  }

  /**
   * The response that showed success, when the spec's `success` has a `response`: read the
   * created record from it, e.g. to clean it up.
   */
  get acceptedResponse(): Response | undefined {
    return this.accepted;
  }

  /**
   * Every response to the request `success.response` describes since the last `submit()`,
   * whatever its status: a form can create a record and still fail afterwards.
   */
  get responses(): readonly Response[] {
    return [...this.sent];
  }

  /** The request the form sent, for a failure. */
  private sentText(): Promise<string> {
    return describeSent(this.success.response, this.submitted, this.sent);
  }

  /** The fields as filled so far, with the value each was given. */
  get values(): readonly FilledField[] {
    return this.filled;
  }

  /** The control of a field, found by its rules. */
  /**
   * What a text-like field holds now, or `undefined` for a control that is not an input: to see
   * whether it took the value typed into it.
   */
  async heldValue(key: string): Promise<string | undefined> {
    const control = await this.field(key);
    return control.evaluate((el) =>
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : undefined,
    );
  }

  /** The control of the field `key`, found by the spec's rules; fails with every way it searched when none matches. */
  async field(key: string): Promise<Locator> {
    const def = this.def(key);
    return find(
      this.root,
      fieldStrategies(key, def),
      `${this.spec.name} › ${key}`,
      this.timeoutOf(key),
    );
  }

  /**
   * Fills every field in order with a valid value, or the value `set` gives. A field whose `when`
   * condition does not hold in the page is left alone.
   */
  async fill(set: Readonly<Record<string, FieldValue>> = {}): Promise<readonly FilledField[]> {
    for (const key of Object.keys(set)) this.def(key);
    const values = await formValues(this.spec, {
      seed: this.options.seed ?? "spectarum",
      ...(this.options.unique && { unique: this.options.unique }),
      ...(this.options.faker !== undefined && { faker: this.options.faker }),
      context: { page: this.page, api: this.options.api ?? noApi(this.spec.name) },
    });
    this.filled = [];
    // What each field gets: `set` (a case's wrong value), then the spec's `values`, then the
    // generated value. Custom fills see all of them, to set several fields with one widget.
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
    // A field that must equal another (a confirmation) copies it, unless it was given its own.
    const all = matched(this.spec, chosen, new Set([...Object.keys(set), ...Object.keys(given)]));
    for (const [key, def] of Object.entries(this.spec.fields)) {
      const value = all[key] as FieldValue;
      if (def.when && !(await this.holds(key))) {
        this.filled.push({ field: key, value, filled: false });
        continue;
      }
      const control = await this.field(key);
      const context = {
        key,
        def,
        page: this.page,
        doc: this.frame,
        timeout: this.timeoutOf(key),
        values: all,
        api: this.options.api ?? noApi(this.spec.name),
      };
      try {
        await def.beforeFill?.(control, value);
        await fill(control, value, context);
        await def.afterFill?.(control, value);
      } catch (error) {
        if (error instanceof FormError) throw error;
        throw new FormError(
          `${this.spec.name} › ${key}: filling ${shownValue(key, def, value)} failed: ${(error as Error).message}`,
        );
      }
      this.lastControl = control;
      this.filled.push({
        field: key,
        value: await reported(control, def.kind, value),
        filled: true,
      });
    }
    return this.filled;
  }

  /**
   * Submits the form: clicks its submit control, or presses the spec's key in the last field.
   * With `keyboard: true`, moves to the submit control with Tab and presses Enter instead.
   */
  async submit(how: { readonly keyboard?: boolean } = {}): Promise<void> {
    const success = this.success;
    this.before = new Set(await showing(this.page, success, this.frame));
    this.sent = [];
    // Listen from the first submit only, and once: a form opened just to fill or read errors
    // leaves nothing on the page.
    if (success.response && !this.submitted) {
      this.page.on("response", (response) => {
        if (sameRequest(response, success)) this.sent.push(response);
      });
    }
    this.submitted = true;
    if (success.response)
      this.response = this.page.waitForResponse((response) => responseMatches(response, success), {
        timeout: success.timeout ?? SUCCESS_TIMEOUT,
      });
    this.response?.catch(() => {}); // awaited, and reported, by expectAccepted
    const submit = this.spec.submit;
    const timeout = submit?.timeout ?? this.spec.timeout ?? this.options.timeout ?? FIELD_TIMEOUT;
    if (submit?.press !== undefined) {
      const target =
        this.lastControl ?? (await this.field(Object.keys(this.spec.fields)[0] as string));
      await target.press(submit.press);
      return;
    }
    const strategies = submitStrategies(this.spec).map((strategy) =>
      strategy === "form-submit"
        ? { selector: 'button[type="submit"], input[type="submit"], button:not([type])' }
        : strategy,
    );
    const button = await find(this.root, strategies, `${this.spec.name} › submit`, timeout);
    if (how.keyboard) {
      await tabTo(this.page, button, `${this.spec.name} › submit`);
      await this.page.keyboard.press("Enter");
      return;
    }
    await button.click({ timeout });
  }

  /** Waits for the spec's signs of success: all of them, or one with `logic: "or"`. */
  async expectAccepted(): Promise<void> {
    const success = this.success;
    const timeout = success.timeout ?? SUCCESS_TIMEOUT;
    const signs = successSigns(
      this.page,
      this.root,
      success,
      timeout,
      this.response,
      (response) => {
        this.accepted = response;
      },
      this.frame,
    );
    if (success.logic === "or") {
      try {
        await Promise.any(signs.map(({ check }) => check()));
      } catch (error) {
        const reasons = (error as AggregateError).errors.map(
          (reason, i) => `  - ${signs[i]?.name}: ${firstLine(reason)}`,
        );
        throw new FormError(
          `${this.spec.name}: the form was not accepted; no sign of success showed:\n${reasons.join("\n")}${await this.fieldErrorsText()}${await this.sentText()}${this.filledText()}`,
        );
      }
      return;
    }
    // Every sign is waited for together, so a failure reports each one, not only the first.
    const results = await Promise.allSettled(signs.map(({ check }) => check()));
    if (results.every((result) => result.status === "fulfilled")) return;
    const lines = results.map((result, i) =>
      result.status === "fulfilled"
        ? `  ✓ ${signs[i]?.name}`
        : `  ✗ ${signs[i]?.name}: ${firstLine(result.reason)}`,
    );
    throw new FormError(
      `${this.spec.name}: the form was not accepted; every sign of success must show:\n${lines.join("\n")}${await this.fieldErrorsText()}${await this.sentText()}${this.filledText()}`,
    );
  }

  /** The errors fields show now, for a failure: often why a form was not accepted. */
  private async fieldErrorsText(): Promise<string> {
    const shown: string[] = [];
    for (const item of this.filled) {
      if (!item.filled) continue;
      try {
        const report = await this.errorOf(item.field);
        if (report.found)
          shown.push(
            `  - ${item.field}: ${report.text ? JSON.stringify(report.text) : "(no text)"}`,
          );
      } catch {
        // A field that is gone (the page moved on) has no error to report.
      }
    }
    return shown.length > 0 ? `\nFields showing an error:\n${shown.join("\n")}` : "";
  }

  /** Reads a field's error now, by every rule, without waiting. */
  async errorOf(key: string): Promise<FieldErrorReport> {
    const def = this.def(key);
    const control = await this.field(key);
    const readings = await readErrors(this.root, key, def, control);
    const found = readings.find((reading) => reading.found);
    return { field: key, found: found !== undefined, text: found?.text ?? "", readings };
  }

  /**
   * Waits for a field to show an error, read only from that field. With `message`, the error must
   * contain it (a string) or match it (a RegExp). Without one, the error the spec expects for the
   * value filled: the message the broken constraint gives, else the field's `message`. A browser's
   * own error is matched by its validity state (`tooShort` for `minLength`), never by its text,
   * which is in the browser's language.
   */
  async expectError(
    key: string,
    message?: string | RegExp,
    timeout = ERROR_TIMEOUT,
    constraint?: Constraint,
  ): Promise<FieldErrorReport> {
    const want = this.expected(key, message, constraint);
    const deadline = Date.now() + timeout;
    for (;;) {
      const report = await this.errorOf(key);
      if (shows(report, want)) return report;
      if (Date.now() >= deadline) throw await this.noError(key, want.message, report);
      await sleep(100);
    }
  }

  /**
   * After submitting an invalid value: waits for the field's error, as `expectError` does, and
   * fails with a `FormAcceptedError` if the form accepted the value instead: the request
   * `success.response` describes succeeded, or a sign of success showed that was not there before
   * submitting.
   */
  async expectRejected(
    key: string,
    message?: string | RegExp,
    timeout = ERROR_TIMEOUT,
    constraint?: Constraint,
  ): Promise<FieldErrorReport> {
    const want = this.expected(key, message, constraint);
    message = want.message;
    const success = this.success;
    const deadline = Date.now() + timeout;
    for (;;) {
      const accepted = await this.acceptedBy(success);
      if (accepted) throw this.wronglyAccepted(key, message, accepted);
      const report = await this.errorOf(key);
      if (shows(report, want)) {
        // A form can create the record and still show an error, e.g. when an upload after it fails.
        const created = await this.acceptedBy(success);
        if (created) throw this.wronglyAccepted(key, message, created);
        return report;
      }
      if (Date.now() >= deadline) throw await this.noError(key, message, report);
      await sleep(100);
    }
  }

  /** What error a field should show: the message given, else the spec's for the value filled. */
  private expected(key: string, message: string | RegExp | undefined, constraint?: Constraint) {
    const def = this.def(key);
    const filled = this.filled.find((item) => item.field === key);
    const broken = constraint ?? (filled ? brokenConstraint(def, filled.value) : undefined);
    const own = message ?? (broken ? def.messages[broken] : undefined) ?? def.message;
    return { message: own, validity: broken ? VALIDITY[broken] : undefined };
  }

  private async noError(
    key: string,
    message: string | RegExp | undefined,
    report: FieldErrorReport,
  ): Promise<FormError> {
    const value = this.filled.find((item) => item.field === key);
    const expected = message === undefined ? "an error" : `an error ${show(message)}`;
    const rules = report.readings
      .map(
        (r) =>
          `  - ${r.rule}: ${r.found ? `found ${r.text ? JSON.stringify(r.text) : "(no text)"}${r.validity?.length ? ` (${r.validity.join(", ")})` : ""}` : "nothing"}`,
      )
      .join("\n");
    return new FormError(
      `${this.spec.name} › ${key}: expected ${expected}${value ? ` after filling ${this.shown(value)}` : ""}. Rules tried:\n${rules}${await this.sentText()}`,
    );
  }

  private wronglyAccepted(
    key: string,
    message: string | RegExp | undefined,
    how: string,
  ): FormAcceptedError {
    const value = this.filled.find((item) => item.field === key);
    const expected = message === undefined ? "an error" : `an error ${show(message)}`;
    return new FormAcceptedError(
      `${this.spec.name} › ${key}: expected ${expected}${value ? ` after filling ${this.shown(value)}` : ""}, but the form accepted it: ${how}.${this.filledText()}`,
    );
  }

  /**
   * How the form showed it accepted what was submitted, or `undefined` while it has not. A
   * response that created a record becomes `acceptedResponse`, so it can be cleaned up.
   */
  private async acceptedBy(success: SuccessDef): Promise<string | undefined> {
    const signs = INSTANT.filter((name) => success[name] !== undefined);
    const read = async () => {
      const now = signs.length === 0 ? [] : await showing(this.page, success, this.frame);
      const fresh = now.filter((name) => !this.before.has(name));
      const held = fresh.length > 0 && (success.logic === "or" || now.length === signs.length);
      return { fresh, held };
    };
    let { fresh, held } = await read();
    let created = this.sent.find((response) => responseMatches(response, success));
    if (!held && !created) return undefined;
    // One sign seldom comes alone, and the report should name all: the page can show success
    // before its response event arrives here, or a moment after it.
    const pending = this.response;
    if (held && !created && pending !== undefined) {
      await Promise.race([pending.catch(() => undefined), sleep(1000)]);
      created = this.sent.find((response) => responseMatches(response, success));
    }
    for (let waited = 0; created && !held && signs.length > 0 && waited < 1000; waited += 100) {
      await sleep(100);
      ({ fresh, held } = await read());
    }
    const how: string[] = [];
    if (created) {
      this.accepted = created;
      how.push(
        `${created.request().method()} ${new URL(created.url()).pathname} returned ${created.status()}`,
      );
    }
    if (held) how.push(`${fresh.map((name) => signName(success, name)).join(" and ")} showed`);
    return how.join(" and ");
  }

  private def(key: string) {
    const def = this.spec.fields[key];
    if (!def)
      throw new FormError(
        `${this.spec.name}: no field "${key}" (fields: ${Object.keys(this.spec.fields).join(", ")}).`,
      );
    return def;
  }

  private timeoutOf(key: string): number {
    return (
      this.spec.fields[key]?.timeout ?? this.spec.timeout ?? this.options.timeout ?? FIELD_TIMEOUT
    );
  }

  /** Whether a field's condition holds in the page now. */
  private async holds(key: string): Promise<boolean> {
    const condition = this.def(key).when;
    if (!condition) return true;
    const filled = this.filled.find((item) => item.field === condition.field);
    if (filled && !filled.filled) return false; // its own condition did not hold
    const control = await this.field(condition.field);
    const now = await currentValue(control);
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

  /** What a field was filled with, as a failure shows it. */
  private shown(item: FilledField): string {
    return shownValue(item.field, this.spec.fields[item.field], item.value);
  }
}

/** How many times `tabTo` presses Tab before giving up: a form may hold a hundred checkboxes. */
const MAX_TABS = 300;

/**
 * Presses Tab until `target` (or an element inside it) has the focus, as a keyboard user moves
 * through a page. Throws a `FormError` naming `what` when Tab never gets there.
 */
export async function tabTo(page: Page, target: Locator, what: string): Promise<void> {
  const focused = () =>
    target
      .first()
      .evaluate((element) => {
        const active = element.ownerDocument.activeElement;
        return active !== null && (element === active || element.contains(active));
      })
      .catch(() => false);
  for (let presses = 0; presses <= MAX_TABS; presses++) {
    if (await focused()) return;
    await page.keyboard.press("Tab");
  }
  throw new FormError(
    `${what}: Tab never reached it in ${MAX_TABS} presses, so a keyboard user cannot get there.`,
  );
}
