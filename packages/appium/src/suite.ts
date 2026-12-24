import {
  type CaseContext,
  DependencyError,
  type RegisteredResources,
  type Resource,
  suite,
  type TestCase,
  type TestSuite,
  testCase,
} from "@spectarum/core";
import { rejectUnknown } from "@spectarum/core/internal";
import type { FakerLike } from "@spectarum/data";
import {
  type CaseOptions,
  type CustomCase,
  type FieldValue,
  type FormCase,
  type FormSpec,
  formCases,
} from "@spectarum/ui";
import { A11Y_CASE, type A11yOptions, a11yOptions, expectAccessible } from "./a11y.js";
import type { MobileApp } from "./app.js";
import { type Link, linkTo, openLink, paramsOf } from "./deep-link.js";
import { acceptedForms, beforeSubmit, type FormDriver, openForm, scroller } from "./driver.js";
import { FormAcceptedError, FormError, NotTypedError, PickerRefusedError } from "./errors.js";
import { type Seen, saving, watch } from "./evidence.js";
import {
  BACKGROUND_CASE,
  type BackgroundOptions,
  backgroundCase,
  extraCaseProblems,
  OFFLINE_CASE,
  type OfflineOptions,
  offlineCase,
  ROTATE_CASE,
  rotateCase,
  UNSAVED_CASE,
  type UnsavedChangesOptions,
  unsavedChangesCase,
} from "./extra-cases.js";
import type { Platform } from "./selectors.js";
import { withSkips } from "./skips.js";
import { checkSupported } from "./unsupported.js";

/** A case's context: everything a Spectarum case gets, and the app's session. */
export interface MobileCaseContext extends CaseContext<RegisteredResources> {
  /** The WebdriverIO session the app runs in. */
  readonly driver: WebdriverIO.Browser;
  /** For an edit form: the record made through the API for this case to edit. */
  readonly record?: Readonly<Record<string, unknown>>;
}

/** A case written as code: it gets the opened form and does the rest. */
export interface ScriptedCase {
  /** The case's title. */
  readonly title: string;
  /** Tags for this case. */
  readonly tags?: readonly string[];
  /** Does the case with the opened form; throwing fails it. */
  run(form: FormDriver, context: MobileCaseContext): unknown;
}

/** What `formSuite` takes: the app, which cases to run, your own cases and hooks. */
export interface FormSuiteOptions {
  /** The app the form is in: `appium({ apk: "./app-release.apk" })`. */
  readonly app: MobileApp;
  /** The suite's title. Defaults to the spec's name: "signup form". */
  readonly title?: string;
  /** Invalid cases only for these fields. */
  readonly fields?: readonly string[];
  /** No invalid cases for these fields. */
  readonly except?: readonly string[];
  /** Include the valid submission. Defaults to `true`. */
  readonly valid?: boolean;
  /** `false` runs only the cases written by hand: no valid submission, no invalid cases. */
  readonly generated?: false;
  /** Cases written by hand, after the derived ones: values and the expected error, or code. */
  readonly cases?: readonly (CustomCase | ScriptedCase)[];
  /** Cases to skip, by title or id, each with the reason. */
  readonly skip?: Readonly<Record<string, string>>;
  /** Tags for every case. */
  readonly tags?: readonly string[];
  /**
   * The faker for fields with a `faker` generator. Defaults to `@faker-js/faker` when it is
   * installed; `false` never loads it.
   */
  readonly faker?: FakerLike | false;
  /** Milliseconds to wait for each field, unless the spec or the field says otherwise. Defaults to 20000. */
  readonly timeout?: number;
  /** Milliseconds to wait for an invalid case's error. Defaults to 5000. */
  readonly errorTimeout?: number;
  /** The app's platform. Defaults to what the session says. */
  readonly platform?: Platform;
  /**
   * For a spec with a `resource`: the fields whose values find the record a valid submission
   * created, so it is deleted after the case. Defaults to the fields marked `unique()`, else the
   * email fields. Only a record the lookup did not find before the submit is deleted, and only
   * after a sign of success showed.
   */
  readonly createdBy?: readonly string[];
  /**
   * Where a failing case saves a screenshot, the app's page source and the device's log, as
   * `<artifacts>/<suite>/<case>.png`, `.xml` and `.log`; the failure says where, and how the app
   * crashed when the log shows it did. Relative to the working directory. Defaults to
   * `"test-results/appium"`; `false` saves nothing.
   */
  readonly artifacts?: string | false;
  /**
   * Records every case and keeps the video of the ones that fail, beside the screenshot, as
   * `<case>.mp4`. Defaults to `false`: recording slows a device down.
   */
  readonly video?: boolean;
  /**
   * For an edit form (a spec whose `url` names the record, `/categories/:id/edit`): the deep link
   * that opens the form, as a prefix the filled-in url is added to (`"demo://app"` opens
   * `demo://app/categories/12/edit`), or a function of the url and the record. Each case creates
   * the record through the API, then opens the link after `beforeOpen`.
   */
  readonly link?: Link;
  /**
   * For an edit form: after a valid submission shows success, read the record through the API
   * and check that it holds what was typed into its text, number and toggle fields. Defaults to
   * `true`: Appium does not see the app's requests, so this is what says the edit was saved.
   */
  readonly checkSaved?: boolean;
  /**
   * Adds "shows an error when offline": the form is submitted with Wi-Fi and mobile data off, and
   * the app must show `text`, not success; back online, the same form submits. Android only, and
   * not on a device connected over Wi-Fi, which would lose Appium too.
   */
  readonly offline?: OfflineOptions;
  /**
   * Adds "keeps its values when rotated": the filled form is turned to landscape, must hold what it
   * held, and submits once turned back.
   */
  readonly rotate?: boolean;
  /**
   * Adds "keeps its values in the background": the app is left with the form filled for `seconds`
   * (3 by default), must hold what it held, and submits.
   */
  readonly background?: boolean | BackgroundOptions;
  /**
   * Adds "warns before leaving with unsaved changes": `true` presses Android's Back on the filled
   * form and expects a dialog; `{ leave, text }` taps something of the app's, or names what a
   * dialog of its own asks.
   */
  readonly unsavedChanges?: boolean | UnsavedChangesOptions;
  /**
   * Adds "has no accessibility problems": every control of the open form that can be tapped or
   * typed in has a name a screen reader can say, and is at least 48 dp wide and high. Android only.
   */
  readonly a11y?: boolean | A11yOptions;
  /** Runs once the app is fresh, before the form is looked for: sign in, go to the form's screen. */
  beforeOpen?(driver: WebdriverIO.Browser, context: MobileCaseContext): unknown;
  /** Runs after the form accepted a submission, even one it should have rejected. */
  afterAccepted?(form: FormDriver, context: MobileCaseContext): unknown;
}

const SUITE_KEYS = {
  app: 1,
  title: 1,
  fields: 1,
  except: 1,
  valid: 1,
  generated: 1,
  cases: 1,
  skip: 1,
  tags: 1,
  faker: 1,
  timeout: 1,
  errorTimeout: 1,
  platform: 1,
  createdBy: 1,
  artifacts: 1,
  video: 1,
  link: 1,
  checkSaved: 1,
  offline: 1,
  rotate: 1,
  background: 1,
  unsavedChanges: 1,
  a11y: 1,
  beforeOpen: 1,
  afterAccepted: 1,
} satisfies Record<keyof FormSuiteOptions, unknown>;

/** The web suite's options a phone cannot do, and why. */
const WEB_ONLY: Readonly<Record<string, string>> = {
  serverError: "Appium cannot answer the app's requests; offline cuts the connection instead",
  keyboard: "not supported on mobile",
  visual: "screenshot comparison is not supported on mobile",
  unsafeText: "not supported on mobile",
  signIn: "signs a browser in; sign the app in with beforeOpen: signIn(signInForm, credentials)",
  afterLoad: "use beforeOpen",
  browser: "the browser matrix is not supported on mobile; one suite runs on one device",
  matrix: "the browser matrix is not supported on mobile; one suite runs on one device",
  clock: "not supported on mobile",
  mock: "Appium cannot answer the app's requests; not supported on mobile",
  serial: "a suite's cases always run one after another on its device",
};

/**
 * Every case of a form as a suite, run in an app through Appium: the valid submission, one
 * invalid case per constraint on its fields, then the cases written by hand. The app restarts
 * before each case, and the cases run one after another. Register it with `@spectarum/vitest`.
 *
 * An invalid case passes when the field it is about shows its error. It fails if the error does
 * not show, or if a sign of success shows instead.
 *
 * With a `resource` on the spec, each case builds a payload through the API first and fills the
 * form with it, and the record a valid submission creates is found through the API (by
 * `createdBy`) and deleted.
 *
 * @example
 * // mobile/signup.test.ts
 * import { appium, formSuite } from "@spectarum/appium";
 * import { register } from "@spectarum/vitest";
 *
 * const app = appium({ apk: "./app-release.apk" });
 * register([formSuite(signupForm, { app })]);
 */
export function formSuite(spec: FormSpec, options: FormSuiteOptions): TestSuite {
  const where = `formSuite(${spec.name})`;
  rejectUnknown(where, options, SUITE_KEYS, WEB_ONLY);
  if (typeof options?.app?.open !== "function") {
    throw new TypeError(
      `${where}: give the app the form is in: { app: appium({ apk: "./app-release.apk" }) }.`,
    );
  }
  checkSupported(spec, where);
  if (edits(spec)) {
    if (!spec.resource) {
      throw new TypeError(
        `${where}: its url names a record (${spec.url}), but the spec has no resource to make one with.`,
      );
    }
    if (options.link === undefined) {
      throw new TypeError(
        `${where}: an edit form (url ${spec.url}) opens by a deep link; give formSuite a link, such as { link: "myapp://app" }.`,
      );
    }
  }
  const problems = extraCaseProblems(options);
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);
  const a11y = a11yOptions(options.a11y, where);
  const createdBy = createdKeys(spec, options, where);
  const scripted = (options.cases ?? []).filter(isScripted);
  const data = (options.cases ?? []).filter((c): c is CustomCase => !isScripted(c));
  const title = options.title ?? spec.name;
  const nodes: TestCase[] = formCases(spec, caseOptions(options, data)).map((c) =>
    testCase(
      c.title,
      saving(options, title, c.title, (context, seen) =>
        runCase(spec, c, options, context, createdBy, seen),
      ),
    ),
  );
  for (const c of scripted) {
    nodes.push(
      testCase(
        c.title,
        saving(options, title, c.title, async (context, seen) => {
          const { form, full } = await open(spec, options, context, c.title, seen);
          await withCleanup(spec, form, context, createdBy, () => c.run(form, full));
        }),
        c.tags ? { tags: c.tags } : {},
      ),
    );
  }
  const extra = (
    name: string,
    run: (
      form: FormDriver,
      step: <T>(title: string, body: () => Promise<T>) => Promise<T>,
    ) => Promise<void>,
  ) =>
    nodes.push(
      testCase(
        name,
        saving(options, title, name, async (context, seen) => {
          const { form } = await open(spec, options, context, name, seen);
          await withCleanup(spec, form, context, createdBy, () =>
            run(form, (what, body) => context.step(what, body)),
          );
        }),
      ),
    );
  const { offline, background, unsavedChanges } = options;
  if (offline) extra(OFFLINE_CASE, (form, step) => offlineCase(form, spec, offline, step));
  if (options.rotate) extra(ROTATE_CASE, (form, step) => rotateCase(form, spec, step));
  if (background) {
    const given = background === true ? {} : background;
    extra(BACKGROUND_CASE, (form, step) => backgroundCase(form, spec, given, step));
  }
  if (unsavedChanges) {
    const given = unsavedChanges === true ? {} : unsavedChanges;
    extra(UNSAVED_CASE, (form, step) => unsavedChangesCase(form, spec, given, step));
  }
  if (a11y) {
    extra(A11Y_CASE, (form) =>
      expectAccessible(form.driver, a11y, spec.name, scroller(form.driver, form.platform)),
    );
  }
  return suite(title, withSkips(nodes, options.skip, where), {
    serial: true,
    ...(options.tags && { tags: options.tags }),
  });
}

async function runCase(
  spec: FormSpec,
  c: FormCase,
  options: FormSuiteOptions,
  context: CaseContext,
  createdBy: readonly string[],
  seen: Seen,
): Promise<void> {
  const { form, full } = await open(spec, options, context, c.title, seen);
  await withCleanup(spec, form, context, createdBy, async () => {
    let pickerRefused: string | undefined;
    let typingRefused: string | undefined;
    await context.step("fill", async () => {
      try {
        await form.fill(c.set);
      } catch (error) {
        if (error instanceof NotTypedError && error.field === c.field && mayRefuse(spec, c)) {
          typingRefused = `${c.field} refused ${JSON.stringify(c.set[c.field])} as it was typed: it stayed empty`;
          return;
        }
        // A picker that keeps out what the rule forbids: a date past min or max, a file of a
        // type the app does not accept.
        const bound = c.constraint === "min" || c.constraint === "max" || c.constraint === "accept";
        const ours = error instanceof PickerRefusedError && error.field === c.field;
        if (!ours || c.kind !== "invalid" || !bound) throw error;
        const set = c.set[c.field ?? ""];
        const shown = set instanceof File ? set.name : JSON.stringify(set);
        pickerRefused = `${c.field} refused ${shown}: ${error.reason}`;
      }
    });
    const refused = pickerRefused ?? typingRefused ?? (await refusedAsTyped(spec, c, form));
    if (refused !== undefined) {
      // The field dropped what was typed past its rule: the form cannot be given the value.
      await context.step(refused, async () => {});
      return;
    }
    await context.step("submit", () => form.submit());
    if (c.expect.accepted) {
      await context.step("expect the form to accept it", () => form.expectAccepted());
      if (full.record && options.checkSaved !== false && spec.resource) {
        const { resource } = spec;
        const record = full.record;
        await context.step("check the record through the API", () =>
          checkSaved(spec, resource, record, form, context),
        );
      }
      await options.afterAccepted?.(form, full);
      return;
    }
    const { field, message } = c.expect;
    try {
      await context.step(`expect an error on ${field}`, () =>
        form.expectRejected(field, message, options.errorTimeout, c.constraint),
      );
    } catch (error) {
      if (error instanceof FormAcceptedError) await options.afterAccepted?.(form, full);
      throw error;
    }
  });
}

/** Whether a field may keep a case's value out as it is typed: too long, or not a number it takes. */
function mayRefuse(spec: FormSpec, c: FormCase): boolean {
  if (c.kind !== "invalid" || c.field === undefined) return false;
  const kind = spec.fields[c.field]?.kind;
  return (
    kind === "number" || kind === "phone" || (c.constraint === "maxLength" && kind !== "password")
  );
}

/**
 * For a too-long or number case: when the field holds less than was typed, as a field with an
 * Android `maxLength` filter (or a number field that drops a minus) does, a note saying so. Such a
 * field enforces its rule as the value is typed. A password is left out: Android may mask it.
 */
async function refusedAsTyped(
  spec: FormSpec,
  c: FormCase,
  form: FormDriver,
): Promise<string | undefined> {
  if (c.kind !== "invalid" || c.field === undefined) return undefined;
  const def = spec.fields[c.field];
  const typed = c.set[c.field];
  if (!def || def.kind === "password") return undefined;
  if (def.kind === "number" ? typeof typed !== "number" : c.constraint !== "maxLength") {
    return undefined;
  }
  if (typeof typed !== "string" && typeof typed !== "number") return undefined;
  const held = await form.heldValue(c.field);
  if (held === undefined) return undefined;
  const wanted = String(typed);
  const refused =
    def.kind === "number"
      ? held.replace(/[\s,]/g, "") === "" || Number(held.replace(/[\s,]/g, "")) !== typed
      : held !== "" && held.length < wanted.length && wanted.startsWith(held);
  return refused
    ? `${c.field} refused ${JSON.stringify(wanted)} as it was typed: it holds ${JSON.stringify(held)}`
    : undefined;
}

async function open(
  spec: FormSpec,
  options: FormSuiteOptions,
  context: CaseContext,
  title: string,
  seen: Seen,
): Promise<{ form: FormDriver; full: MobileCaseContext }> {
  // A deep link starts the app itself, unless beforeOpen needs it running first.
  const linked = edits(spec) && spec.resource !== undefined && !options.beforeOpen;
  const driver = await context.step("open the app", () =>
    options.app.open(linked ? { launch: false } : {}),
  );
  await watch(driver, seen, options);
  let record: Record<string, unknown> | undefined;
  if (edits(spec) && spec.resource) {
    const resource = spec.resource;
    record = (await context.step("create the record to edit", () =>
      context.create(resource),
    )) as Record<string, unknown>;
  }
  const full: MobileCaseContext = {
    ...context,
    driver,
    ...(record && { record }),
  } as MobileCaseContext;
  await options.beforeOpen?.(driver, full);
  if (record && spec.resource) {
    const url = linkTo(
      `formSuite(${spec.name})`,
      spec.url as string,
      spec.resource,
      record,
      options.link as Link,
    );
    await context.step(`open ${url}`, () => openLink(driver, url));
  }
  const values = spec.resource ? await valuesFor(spec, spec.resource, context) : undefined;
  const form = await context.step(`open the ${spec.name}`, () =>
    openForm(driver, spec, {
      seed: `${context.run.seed}/${title}`,
      unique: (label) => context.run.unique(label),
      api: context.api as never,
      ...(options.faker !== undefined && { faker: options.faker }),
      ...(options.timeout !== undefined && { timeout: options.timeout }),
      ...(options.platform !== undefined && { platform: options.platform }),
      ...(values && { values }),
    }),
  );
  return { form, full };
}

/** An edit form: its url names the record it edits. */
function edits(spec: FormSpec): boolean {
  return spec.url !== undefined && paramsOf(spec.url).length > 0;
}

/** Text-like, number and toggle kinds: what a record holds as it was typed. */
const SAVED_KINDS = new Set([
  "text",
  "email",
  "phone",
  "url",
  "search",
  "textarea",
  "number",
  "checkbox",
  "switch",
]);

/**
 * Reads the edited record through the API and fails if a field's property holds something other
 * than what was filled in. Text is compared trimmed and in any case, as an API may tidy it;
 * fields the record does not have, choices, dates and passwords are not compared.
 */
async function checkSaved(
  spec: FormSpec,
  resource: Resource,
  before: Record<string, unknown>,
  form: FormDriver,
  context: CaseContext,
): Promise<void> {
  const id = before[resource.idField ?? "id"] as string | number;
  const read = await context.client(resource).retrieve(id, { expect: 200 });
  const saved = read.body as Record<string, unknown>;
  const wrong: string[] = [];
  for (const { field, value, filled } of form.values) {
    const def = spec.fields[field];
    if (!filled || !def || !SAVED_KINDS.has(def.kind) || isSensitiveField(field, def)) continue;
    if (value !== null && typeof value === "object") continue;
    const property = def.property ?? field;
    const now = valueAt(saved, property);
    if (now === undefined) continue;
    if (!same(value, now)) {
      wrong.push(`${property} holds ${JSON.stringify(now)}, not ${JSON.stringify(value)}`);
    }
  }
  if (wrong.length > 0) {
    throw new FormError(
      `${spec.name}: the form showed success, but the record ${String(id)} read through the API was not saved as filled: ${wrong.join("; ")}. Pass checkSaved: false if the API stores values otherwise.`,
    );
  }
}

function same(filled: string | number | boolean | null | undefined, saved: unknown): boolean {
  if (filled === null || filled === undefined || filled === "") {
    return saved === null || saved === "" || saved === undefined;
  }
  if (typeof filled === "boolean") return saved === filled;
  if (typeof filled === "number" || typeof saved === "number") {
    return Number(filled) === Number(saved);
  }
  return String(saved).trim().toLowerCase() === String(filled).trim().toLowerCase();
}

function isSensitiveField(key: string, def: FormSpec["fields"][string]): boolean {
  return def.kind === "password" || /pass|secret|token/i.test(key);
}

/** Each field's value from a payload built through the API: plain values only. */
async function valuesFor(
  spec: FormSpec,
  resource: Resource,
  context: CaseContext,
): Promise<Record<string, FieldValue>> {
  const built = await context.step("build the values through the API", () =>
    context.build(resource),
  );
  const body = built.body as Record<string, unknown>;
  const values: Record<string, FieldValue> = {};
  for (const [key, def] of Object.entries(spec.fields)) {
    if (def.value !== undefined) continue;
    const raw = valueAt(body, def.property ?? key);
    if (
      raw === null ||
      typeof raw === "string" ||
      typeof raw === "number" ||
      typeof raw === "boolean"
    ) {
      values[key] = raw;
    }
  }
  return values;
}

function valueAt(body: Record<string, unknown>, path: string): unknown {
  if (path in body) return body[path];
  let at: unknown = body;
  for (const segment of path.split(".")) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[segment];
  }
  return at;
}

/** The fields that find a created record: `createdBy`, else unique fields, else email fields. */
function createdKeys(spec: FormSpec, options: FormSuiteOptions, where: string): string[] {
  // An edit form saves the record the case made, which is deleted as every made record is.
  if (!spec.resource || edits(spec)) return [];
  const keys = Object.keys(spec.fields);
  if (options.createdBy) {
    for (const key of options.createdBy) {
      if (!keys.includes(key)) {
        throw new TypeError(
          `${where}: createdBy names no field "${key}" (fields: ${keys.join(", ")}).`,
        );
      }
    }
    return [...options.createdBy];
  }
  const unique = keys.filter((key) => spec.fields[key]?.unique);
  if (unique.length > 0) return unique;
  return keys.filter((key) => spec.fields[key]?.kind === "email");
}

/**
 * Runs a case's body, then puts the record its submission created on the case's cleanup: found
 * through the API by the values the `createdBy` fields were filled with. Appium does not see the
 * app's requests, so this is how a mobile suite knows what to delete. Only a record that the
 * lookup did not find before the submit, after a sign of success showed, counts as created: a
 * record that was already there, or a form that showed no success, deletes nothing.
 */
async function withCleanup(
  spec: FormSpec,
  form: FormDriver,
  context: CaseContext,
  createdBy: readonly string[],
  body: () => unknown,
): Promise<void> {
  const resource = spec.resource;
  if (!resource || createdBy.length === 0) {
    await body();
    return;
  }
  // What the lookup finds before each submit: a record found then was not made by this case.
  let existed = false;
  beforeSubmit.set(form, async () => {
    const where = whereOf(spec, form, createdBy);
    existed = where !== undefined && (await lookup(context, resource, where)) !== undefined;
  });
  let failure: { error: unknown } | undefined;
  try {
    await body();
  } catch (error) {
    failure = { error };
  }
  try {
    const where = whereOf(spec, form, createdBy);
    if (acceptedForms.has(form) && !existed && where !== undefined) {
      const record = await lookup(context, resource, where);
      if (record === undefined && failure === undefined) {
        const fields = Object.entries(where).map(([k, v]) => `${k} = ${JSON.stringify(v)}`);
        throw new FormError(
          `${spec.name}: the form showed success, but no record where ${fields.join(", ")} was found through the API to delete. Name the fields that find it with createdBy.`,
        );
      }
      const id = record?.[resource.idField ?? "id"];
      if (typeof id === "string" || typeof id === "number") {
        context.client(resource).adopt(id, record);
      }
    }
  } catch (error) {
    // The case's own failure says more than one in cleaning up after it.
    failure ??= { error };
  }
  if (failure) throw failure.error;
}

/** The values the `createdBy` fields were filled with, or `undefined` when one was left empty. */
function whereOf(
  spec: FormSpec,
  form: FormDriver,
  createdBy: readonly string[],
): Record<string, unknown> | undefined {
  const where: Record<string, unknown> = {};
  for (const key of createdBy) {
    const item = form.values.find((filled) => filled.field === key);
    const value = item?.value;
    if (!item?.filled || value === null || value === "" || typeof value === "object") {
      return undefined;
    }
    where[spec.fields[key]?.property ?? key] = value;
  }
  return where;
}

/** The record `where` finds through the API, `undefined` when there is none; other failures throw. */
async function lookup(
  context: CaseContext,
  resource: Resource,
  where: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  try {
    return (await context.find(resource, where)) as Record<string, unknown>;
  } catch (error) {
    // `find` throws a DependencyError with no cause when the list has no such row; one with a
    // cause, or any other error, is a failed request, which is reported.
    if (
      error instanceof DependencyError &&
      error.cause === undefined &&
      /: no .+ where .+ returned \d+ row/.test(error.message)
    ) {
      return undefined;
    }
    throw error;
  }
}

function caseOptions(options: FormSuiteOptions, cases: readonly CustomCase[]): CaseOptions {
  return {
    ...(options.fields && { fields: options.fields }),
    ...(options.except && { except: options.except }),
    ...(options.valid !== undefined && { valid: options.valid }),
    ...(options.generated === false && { generated: false as const }),
    ...(cases.length > 0 && { cases }),
  };
}

function isScripted(value: CustomCase | ScriptedCase): value is ScriptedCase {
  return typeof (value as ScriptedCase).run === "function";
}
