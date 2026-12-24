import type { Page } from "@playwright/test";
import { type CaseContext, type TestCase, type TestSuite, testCase } from "@spectarum/core";
import { rebuildable, rejectUnknown } from "@spectarum/core/internal";
import type { FakerLike } from "@spectarum/data";
import {
  type CaseOptions,
  type CustomCase,
  type FormCase,
  type FormSpec,
  formCases,
} from "@spectarum/ui";
import { A11Y_CASE, type A11yOptions, a11yOptions, expectAccessible } from "./a11y.js";
import { FormAcceptedError, type FormDriver, openForm } from "./driver.js";
import {
  extraCaseProblems,
  KEYBOARD_CASE,
  keyboardCase,
  SERVER_ERROR_CASE,
  type ServerErrorOptions,
  serverErrorCase,
  UNSAFE_TEXT_CASE,
  UNSAVED_CASE,
  type UnsafeTextOptions,
  type UnsavedChangesOptions,
  unsafeTextCase,
  unsavedChangesCase,
  VISUAL_CASE,
  type VisualOptions,
  visualCase,
} from "./extra-cases.js";
import { FormError } from "./locate.js";
import { PAGE_SETUP_KEYS, type PageSetupOptions, pageSuite, setUpPage } from "./page-setup.js";
import { adoptCreated, prepare, prepareAction } from "./resource-form.js";
import {
  type FormCaseContext,
  pageOf,
  type SuiteSignIn,
  signInAt,
  webDefaults,
  withSkips,
} from "./suite-shared.js";

/** A case written as code: it gets the opened form and does the rest. */
export interface ScriptedCase {
  /** The case's title. */
  readonly title: string;
  /** Tags for this case. */
  readonly tags?: readonly string[];
  /** Does the case with the opened form; throwing fails it. */
  run(form: FormDriver, context: FormCaseContext): unknown;
}

/** What `formSuite` takes: which cases to run, your own cases, sign-in, hooks and extra checks. */
export interface FormSuiteOptions extends PageSetupOptions {
  /** The suite's title. Defaults to the spec's name: "product form". */
  readonly title?: string;
  /** Invalid cases only for these fields. */
  readonly fields?: readonly string[];
  /** No invalid cases for these fields. */
  readonly except?: readonly string[];
  /** Include the valid submission. Defaults to `true`. */
  readonly valid?: boolean;
  /**
   * Adds a valid case for each limit of a field: `accepts name of 100 characters`, `accepts quantity
   * of 1`. It also fails when the input itself is too short for the limit (its `maxlength`).
   */
  readonly boundaries?: boolean;
  /** `false` runs only the cases written by hand: no valid submission, no invalid cases. */
  readonly generated?: false;
  /** Cases written by hand, after the derived ones: values and the expected error, or code. */
  readonly cases?: readonly (CustomCase | ScriptedCase)[];
  /**
   * Cases to skip, by title or id, each with the reason: a known bug, or a rule the form does not
   * have yet. The case still shows in the report, as skipped.
   */
  readonly skip?: Readonly<Record<string, string>>;
  /** Tags for every case: `["forms"]` lets `--grep @forms` pick them. */
  readonly tags?: readonly string[];
  /** Run its cases one after another, never side by side. */
  readonly serial?: boolean;
  /**
   * The faker for fields with a `faker` generator. Defaults to `@faker-js/faker` when it is
   * installed; `false` never loads it.
   */
  readonly faker?: FakerLike | false;
  /** Milliseconds to wait for each field, unless the spec or the field says otherwise. */
  readonly timeout?: number;
  /** Milliseconds to wait for an invalid case's error. Defaults to 5000. */
  readonly errorTimeout?: number;
  /**
   * Signs the browser in through the API before the form opens, so no case meets the login page:
   * `{ storage: "sessionStorage", key: "token" }`, or `{ cookie: "session" }`. Needs Spectarum's
   * config.
   */
  readonly signIn?: SuiteSignIn;
  /** Runs before the form opens, on the test's page: sign in, set a cookie, mock a request. */
  beforeOpen?(page: Page, context: FormCaseContext): unknown;
  /** Runs once the form's page has loaded (and is `ready`): close a tour, accept a banner. */
  afterLoad?(page: Page, context: FormCaseContext): unknown;
  /**
   * Runs after the form accepted a submission, even one it should have rejected: read the record
   * from `form.acceptedResponse` and delete it.
   */
  afterAccepted?(form: FormDriver, context: FormCaseContext): unknown;
  /**
   * Adds a case that runs axe on the open form: `true`, or which rules and impacts count. Needs
   * `@axe-core/playwright` installed.
   */
  readonly a11y?: boolean | A11yOptions;
  /**
   * Adds "shows an error when the server fails": the form's request (the spec's
   * `success.response`, or `request`) answers 500, and the page must show an error, not success.
   */
  readonly serverError?: boolean | ServerErrorOptions;
  /**
   * Adds "warns before leaving with unsaved changes": `true` closes the filled page and expects
   * the browser's "Leave site?"; `{ leave, text }` clicks away and expects the app's own dialog.
   */
  readonly unsavedChanges?: boolean | UnsavedChangesOptions;
  /**
   * Adds "fills and submits with the keyboard": each field is reached with Tab, in order, text
   * fields are typed, and the form is submitted with Enter on its submit button.
   */
  readonly keyboard?: boolean;
  /**
   * Adds "looks as it did": a screenshot of the open form, compared with the one accepted before
   * (Playwright's `toHaveScreenshot`; `--update-snapshots` accepts a new look).
   */
  readonly visual?: boolean | VisualOptions;
  /**
   * Adds "shows unsafe text as text": `<img src=x onerror=…>` saved through the form's plain text
   * fields must not run, on the form's page and on `shownAt`, where it must show as text.
   */
  readonly unsafeText?: boolean | UnsafeTextOptions;
}

const SUITE_KEYS = {
  title: 1,
  fields: 1,
  except: 1,
  valid: 1,
  boundaries: 1,
  generated: 1,
  cases: 1,
  skip: 1,
  tags: 1,
  faker: 1,
  timeout: 1,
  errorTimeout: 1,
  signIn: 1,
  beforeOpen: 1,
  afterLoad: 1,
  afterAccepted: 1,
  serial: 1,
  a11y: 1,
  serverError: 1,
  unsavedChanges: 1,
  keyboard: 1,
  visual: 1,
  unsafeText: 1,
  ...PAGE_SETUP_KEYS,
} satisfies Record<keyof FormSuiteOptions, unknown>;

/**
 * Every case of a form as a suite, one test per case, each on its own page: the valid submission,
 * one invalid case per constraint on its fields, then the cases written by hand. Register it like
 * any suite; the cases need a browser, so they run on Playwright.
 *
 * An invalid case passes when the field it is about shows its error, read from that field only.
 * It fails if the error does not show, or if the form accepts the value: the request
 * `success.response` describes succeeds, or a sign of success shows.
 *
 * With a `resource` on the spec, each case builds a payload through the API first (creating its
 * dependencies, such as the category a product needs) and fills the form with it; a dependency's
 * option is picked by the field's `optionLabel`. Records the form creates are deleted when the
 * case ends, also when it should not have created them. A spec whose `url` has a `:id` is an edit
 * form: each case first creates the record through the API and opens it.
 *
 * @example
 * // tests/forms.spec.ts
 * import { register } from "@spectarum/playwright";
 * import { formSuite } from "@spectarum/playwright/forms";
 * import { signupForm } from "../forms/signup.form.ts";
 *
 * register([formSuite(signupForm)]);
 * // signup form › submits a valid form
 * // signup form › rejects missing email
 * // signup form › rejects password of 7 characters …
 */
export function formSuite(spec: FormSpec, options: FormSuiteOptions = {}): TestSuite {
  return rebuildable(formCasesSuite(spec, options), ({ web }) =>
    formCasesSuite(spec, { ...webDefaults(web, ["a11y", "boundaries", "keyboard"]), ...options }),
  );
}

function formCasesSuite(spec: FormSpec, options: FormSuiteOptions): TestSuite {
  const where = `formSuite(${spec.name})`;
  rejectUnknown(where, options, SUITE_KEYS);
  if (spec.url === undefined) {
    throw new TypeError(
      `${where}: the spec has no url, so a case cannot open the form on a fresh page.`,
    );
  }
  const problems = extraCaseProblems(spec, options);
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);
  const scripted = (options.cases ?? []).filter(isScripted);
  const data = (options.cases ?? []).filter((c): c is CustomCase => !isScripted(c));
  const nodes: TestCase[] = formCases(spec, caseOptions(options, data)).map((c) =>
    testCase(c.title, (context) => runCase(spec, c, options, context)),
  );
  for (const c of scripted) {
    nodes.push(
      testCase(
        c.title,
        async (context) => {
          const full = { ...context, page: pageOf(context, where) };
          const form = await open(spec, options, full, c.title);
          try {
            await c.run(form, full);
          } finally {
            await adoptCreated(spec, form, context);
          }
        },
        c.tags ? { tags: c.tags } : {},
      ),
    );
  }
  const a11y = a11yOptions(options.a11y);
  if (a11y) {
    nodes.push(
      testCase(A11Y_CASE, async (context) => {
        const full = { ...context, page: pageOf(context, where) };
        await open(spec, options, full, A11Y_CASE);
        await expectAccessible(full.page, a11y, spec.name);
      }),
    );
  }
  const extra = (
    title: string,
    run: (form: FormDriver, context: FormCaseContext) => Promise<void>,
  ) =>
    nodes.push(
      testCase(title, async (context) => {
        const full = { ...context, page: pageOf(context, where) };
        const form = await open(spec, options, full, title);
        try {
          await run(form, full);
        } finally {
          await adoptCreated(spec, form, context);
        }
      }),
    );
  const { serverError, unsavedChanges, visual } = options;
  if (serverError) {
    extra(SERVER_ERROR_CASE, (form, context) =>
      serverErrorCase(form, spec, serverError === true ? {} : serverError, (title, body) =>
        context.step(title, body),
      ),
    );
  }
  if (unsavedChanges) {
    extra(UNSAVED_CASE, (form, context) =>
      unsavedChangesCase(form, spec, unsavedChanges === true ? {} : unsavedChanges, (title, body) =>
        context.step(title, body),
      ),
    );
  }
  if (options.keyboard)
    extra(KEYBOARD_CASE, (form, context) =>
      keyboardCase(form, spec, (title, body) => context.step(title, body)),
    );
  if (visual) {
    extra(VISUAL_CASE, (form) => visualCase(form.page, spec, visual === true ? {} : visual));
  }
  const unsafeText = options.unsafeText;
  if (unsafeText) {
    extra(UNSAFE_TEXT_CASE, (form, context) =>
      unsafeTextCase(form, spec, unsafeText === true ? {} : unsafeText, (title, body) =>
        context.step(title, body),
      ),
    );
  }
  // suite() rejects two cases with one title.
  return pageSuite(
    options.title ?? spec.name,
    withSkips(nodes, options.skip, where),
    options,
    where,
  );
}

async function runCase(
  spec: FormSpec,
  c: FormCase,
  options: FormSuiteOptions,
  context: CaseContext,
): Promise<void> {
  const page = pageOf(context, `formSuite(${spec.name})`);
  const full: FormCaseContext = { ...context, page };
  const form = await open(spec, options, full, c.title);
  await context.step("fill", () => form.fill(limitSet(c, context)));
  const refused = await refusedAsTyped(spec, c, form);
  if (refused !== undefined) {
    // The input dropped the keystrokes: the form cannot be given the value, which is the rule.
    await context.step(refused, async () => {});
    return;
  }
  await fitsInput(c, form, spec);
  try {
    // Inside the try: a submit that fails after the form sent its request may still have created
    // a record, which is cleaned up all the same.
    await context.step("submit", () => form.submit());
    await checkCase(c, options, form, full);
  } finally {
    await adoptCreated(spec, form, context);
  }
}

/**
 * For a number case (`rejects quantity of -1`): when the input holds another number than the one
 * typed, as inputs that drop a minus or extra digits do, a note saying so. Such a field enforces
 * its rule as the value is typed.
 */
async function refusedAsTyped(
  spec: FormSpec,
  c: FormCase,
  form: FormDriver,
): Promise<string | undefined> {
  if (c.kind !== "invalid" || c.field === undefined) return undefined;
  const typed = c.set[c.field];
  if (spec.fields[c.field]?.kind !== "number" || typeof typed !== "number") return undefined;
  const held = await form.heldValue(c.field);
  if (held === undefined) return undefined;
  const number = held.replace(/[\s,]/g, "");
  if (number !== "" && Number(number) === typed) return undefined;
  return `${c.field} refused ${typed} as it was typed: it holds ${JSON.stringify(held)}`;
}

/**
 * What a case sets, with a long text at its limit made this test's own: it starts with a `unique()`
 * value, so a field the app keeps unique takes it, and what a stopped run leaves can be found.
 */
function limitSet(c: FormCase, context: CaseContext): FormCase["set"] {
  const value = c.kind === "valid" && c.field !== undefined ? c.set[c.field] : undefined;
  if (c.field === undefined || c.custom || typeof value !== "string" || !/^x+$/.test(value)) {
    return c.set;
  }
  const unique = context.run.unique();
  return unique.length > value.length
    ? c.set
    : { ...c.set, [c.field]: unique.padEnd(value.length, "x") };
}

/**
 * For a limit's case (`accepts name of 100 characters`): that a person could type it. A script sets
 * a value past an input's `maxlength`; the keyboard stops there.
 */
async function fitsInput(c: FormCase, form: FormDriver, spec: FormSpec): Promise<void> {
  const typed = c.kind === "valid" && !c.custom && c.field ? c.set[c.field] : undefined;
  if (typeof typed !== "string" || c.field === undefined) return;
  const most = await (await form.field(c.field)).evaluate((el) =>
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.maxLength : -1,
  );
  if (most >= 0 && most < typed.length) {
    throw new FormError(
      `${spec.name} › ${c.field}: its input takes ${most} characters (maxlength), so nobody can type the ${typed.length} the spec allows.`,
    );
  }
}

async function checkCase(
  c: FormCase,
  options: FormSuiteOptions,
  form: FormDriver,
  context: FormCaseContext,
): Promise<void> {
  const expectation = c.expect;
  if (expectation.accepted) {
    await context.step("expect the form to accept it", () => form.expectAccepted());
    await options.afterAccepted?.(form, context);
    return;
  }
  const { field, message } = expectation;
  try {
    await context.step(`expect an error on ${field}`, () =>
      form.expectRejected(field, message, options.errorTimeout, c.constraint),
    );
  } catch (error) {
    // The form took an invalid value: clean up what it made, then fail.
    if (error instanceof FormAcceptedError) await options.afterAccepted?.(form, context);
    throw error;
  }
}

async function open(
  spec: FormSpec,
  options: FormSuiteOptions,
  context: FormCaseContext,
  title: string,
): Promise<FormDriver> {
  if (options.signIn) await signInFor(spec, options.signIn, context);
  await options.beforeOpen?.(context.page, context);
  // After beforeOpen: Playwright tries the latest route first, so the mocks win over its own.
  await setUpPage(context.page, options);
  const bound = spec.action
    ? await prepareAction(spec, spec.action, context)
    : spec.resource
      ? await prepare(spec, spec.resource, context)
      : undefined;
  return context.step(`open the ${spec.name}`, () =>
    openForm(context.page, spec, {
      // The run's seed and the case: the same run fills the same values, and so does a replay.
      seed: `${context.run.seed}/${title}`,
      unique: (label) => context.run.unique(label),
      api: context.api,
      ...(options.faker !== undefined && { faker: options.faker }),
      ...(options.timeout !== undefined && { timeout: options.timeout }),
      ...(options.afterLoad && {
        afterLoad: (page: Page) => options.afterLoad?.(page, context),
      }),
      ...bound,
    }),
  );
}

async function signInFor(spec: FormSpec, how: SuiteSignIn, context: FormCaseContext) {
  const platform = how.platform ?? spec.resource?.platform ?? spec.action?.resource.platform;
  if (platform === undefined) {
    throw new TypeError(
      `formSuite(${spec.name}): signIn needs a platform, since the spec has no resource or action.`,
    );
  }
  await signInAt(platform, how, context);
}

function caseOptions(options: FormSuiteOptions, cases: readonly CustomCase[]): CaseOptions {
  return {
    ...(options.fields && { fields: options.fields }),
    ...(options.except && { except: options.except }),
    ...(options.valid !== undefined && { valid: options.valid }),
    ...(options.boundaries !== undefined && { boundaries: options.boundaries }),
    ...(options.generated === false && { generated: false as const }),
    ...(cases.length > 0 && { cases }),
  };
}

function isScripted(value: CustomCase | ScriptedCase): value is ScriptedCase {
  return typeof (value as ScriptedCase).run === "function";
}
