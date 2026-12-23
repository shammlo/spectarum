import {
  type CaseContext,
  type EnvRef,
  isSensitiveKey,
  Redactor,
  Secret,
  suite,
  type TestSuite,
  testCase,
} from "@spectarum/core";
import { isEnvRef, isSecret, rejectUnknown, resolveEnvRef } from "@spectarum/core/internal";
import type { FormSpec } from "@spectarum/ui";
import type { MobileApp } from "./app.js";
import { openLink } from "./deep-link.js";
import { type FormDriver, openForm } from "./driver.js";
import { FormAcceptedError, FormError, show, sleep } from "./errors.js";
import { type Seen, saving, watch } from "./evidence.js";
import type { Platform, TextMatch } from "./selectors.js";
import { withSkips } from "./skips.js";
import { signsOf } from "./success.js";
import type { MobileCaseContext } from "./suite.js";
import { checkSupported } from "./unsupported.js";

/** A credential: as is, a `Secret`, or read from the environment when the case runs. */
export type Credential = string | Secret | EnvRef<string> | EnvRef<Secret>;

/**
 * What to type in each field of a sign-in form, by the spec's field names:
 * `{ email: env("APP_EMAIL"), password: env.secret("APP_PASSWORD") }`. A secret, a password field
 * and a field named like a secret are masked in failures.
 */
export type Credentials = Readonly<Record<string, Credential>>;

/** What `signInSuite` takes: the app, the credentials to type, and what a wrong password shows. */
export interface SignInSuiteOptions {
  /** The app the form is in: `appium({ apk: "./app-release.apk" })`. */
  readonly app: MobileApp;
  /** The suite's title. Defaults to the spec's name: "sign-in form". */
  readonly title?: string;
  /** What to type in each field. Only these fields are filled. */
  readonly credentials: Credentials;
  /**
   * Adds "refuses a wrong password": the same credentials with `field` changed, after which the
   * app must show the text `error` and not sign in.
   */
  readonly wrongPassword?: { readonly field: string; readonly error: TextMatch };
  /** Cases to skip, by title or id, each with the reason. */
  readonly skip?: Readonly<Record<string, string>>;
  /** Tags for every case. */
  readonly tags?: readonly string[];
  /** Milliseconds to wait for each field, unless the spec or the field says otherwise. Defaults to 20000. */
  readonly timeout?: number;
  /** Milliseconds to wait for the wrong password's error. Defaults to 10000. */
  readonly errorTimeout?: number;
  /** The app's platform. Defaults to what the session says. */
  readonly platform?: Platform;
  /**
   * Where a failing case saves a screenshot, and the app's page source and the device's log with
   * the secrets masked in them. Defaults to `"test-results/appium"`; `false` saves nothing.
   */
  readonly artifacts?: string | false;
  /**
   * The deep link that opens the sign-in screen: `"myapp://app/sign-in"`. It starts the app, or
   * opens after `beforeOpen`.
   */
  readonly link?: string;
  /** Runs once the app is fresh, before the form is looked for: go to the sign-in screen. */
  beforeOpen?(driver: WebdriverIO.Browser, context: MobileCaseContext): unknown;
}

const KEYS = {
  app: 1,
  title: 1,
  credentials: 1,
  wrongPassword: 1,
  skip: 1,
  tags: 1,
  timeout: 1,
  errorTimeout: 1,
  platform: 1,
  artifacts: 1,
  link: 1,
  beforeOpen: 1,
} satisfies Record<keyof SignInSuiteOptions, unknown>;

const NOT_HERE: Readonly<Record<string, string>> = {
  video: "a recording would keep the credentials the cases type",
  serial: "a suite's cases always run one after another on its device",
};

const SIGN_IN_CASE = "signs in through the app";
const WRONG_PASSWORD_CASE = "refuses a wrong password";
const WRONG_TIMEOUT = 10_000;

/**
 * Signs in through the app's own sign-in form, as a user does, with credentials from the
 * environment: **signs in through the app** (the spec's `success` shows), and with
 * `wrongPassword`, **refuses a wrong password**. The app restarts before each case; one that keeps
 * its user signed in needs `appium({ apk, reset: "clear" })` to start on the form again.
 *
 * @example
 * register([
 *   signInSuite(signInForm, {
 *     app,
 *     credentials: { email: env("APP_EMAIL"), password: env.secret("APP_PASSWORD") },
 *     wrongPassword: { field: "password", error: /invalid email or password/i },
 *   }),
 * ]);
 */
export function signInSuite(spec: FormSpec, options: SignInSuiteOptions): TestSuite {
  const where = `signInSuite(${spec.name})`;
  rejectUnknown(where, options, KEYS, NOT_HERE);
  if (typeof options?.app?.open !== "function") {
    throw new TypeError(
      `${where}: give the app the form is in: { app: appium({ apk: "./app-release.apk" }) }.`,
    );
  }
  checkSupported(spec, where);
  const problems = credentialProblems(spec, options.credentials);
  const wrong = options.wrongPassword;
  if (wrong !== undefined) {
    if (typeof wrong.field !== "string" || !(wrong.field in (options.credentials ?? {}))) {
      problems.push('wrongPassword.field: one of the credentials, e.g. "password"');
    }
    if (typeof wrong.error !== "string" && !(wrong.error instanceof RegExp)) {
      problems.push("wrongPassword.error: the text the app shows, e.g. /invalid/i");
    }
  }
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);

  const title = options.title ?? spec.name;
  const attempt = (
    name: string,
    wrongField: string | undefined,
    check: (form: FormDriver, context: CaseContext) => Promise<void>,
  ) =>
    testCase(
      name,
      saving({ artifacts: options.artifacts }, title, name, async (context, seen: Seen) => {
        const { link } = options;
        // A link starts the app itself, unless beforeOpen needs it running first.
        const driver = await context.step("open the app", () =>
          options.app.open(link !== undefined && !options.beforeOpen ? { launch: false } : {}),
        );
        await watch(driver, seen, { artifacts: options.artifacts });
        const full = { ...context, driver } as MobileCaseContext;
        await options.beforeOpen?.(driver, full);
        if (link !== undefined) await context.step(`open ${link}`, () => openLink(driver, link));
        const redactor = new Redactor();
        seen.mask = (text) => redactor.redact(text);
        await typeIn(
          { spec, credentials: options.credentials, where, wrongField, redactor, options },
          full,
          (form) => check(form, context),
        );
      }),
    );
  const cases = [
    attempt(SIGN_IN_CASE, undefined, (form, context) =>
      context.step("expect to be signed in", () => form.expectAccepted()),
    ),
    ...(wrong
      ? [
          attempt(WRONG_PASSWORD_CASE, wrong.field, (form, context) =>
            context.step("expect an error, and not to be signed in", () =>
              refused(form, spec, wrong, options.errorTimeout ?? WRONG_TIMEOUT),
            ),
          ),
        ]
      : []),
  ];
  return suite(title, withSkips(cases, options.skip, where), {
    serial: true,
    ...(options.tags && { tags: options.tags }),
  });
}

/**
 * Signs the app in before a suite's form or screen is looked for, for its `beforeOpen`: types the
 * credentials in the app's sign-in form, submits, and waits for its `success`. A case written by hand
 * calls it with the session and its own context: `signIn(form, credentials)(driver, context)`.
 *
 * @example
 * tableSuite(ordersTable, {
 *   app,
 *   beforeOpen: signIn(signInForm, {
 *     email: env("APP_EMAIL"),
 *     password: env.secret("APP_PASSWORD"),
 *   }),
 * });
 */
export function signIn(
  spec: FormSpec,
  credentials: Credentials,
  options: Pick<SignInSuiteOptions, "timeout" | "platform"> = {},
): (driver: WebdriverIO.Browser, context: Pick<CaseContext, "step">) => Promise<void> {
  const where = `signIn(${spec.name})`;
  rejectUnknown(where, options, { timeout: 1, platform: 1 });
  checkSupported(spec, where);
  const problems = credentialProblems(spec, credentials);
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);
  return (driver, context) =>
    context.step("sign in", () =>
      typeIn(
        { spec, credentials, where, wrongField: undefined, redactor: new Redactor(), options },
        { step: context.step, driver },
        (form) => form.expectAccepted(),
      ),
    );
}

interface Attempt {
  readonly spec: FormSpec;
  readonly credentials: Credentials;
  readonly where: string;
  /** The credential to get wrong. */
  readonly wrongField: string | undefined;
  /** Learns the secrets, to mask them. */
  readonly redactor: Redactor;
  readonly options: Pick<SignInSuiteOptions, "timeout" | "platform">;
}

/** Fills the credentials in the form on the screen, submits it, then checks. */
async function typeIn(
  { spec, credentials, where, wrongField, redactor, options }: Attempt,
  context: Pick<MobileCaseContext, "step" | "driver">,
  check: (form: FormDriver) => Promise<void>,
): Promise<void> {
  const typed: Record<string, string> = {};
  try {
    for (const [key, value] of Object.entries(resolved(credentials, where))) {
      const secret =
        isSecret(value) || isSensitiveKey(key) || spec.fields[key]?.kind === "password";
      if (secret) redactor.add(isSecret(value) ? value : new Secret(value, key));
      typed[key] = isSecret(value) ? value.reveal() : value;
    }
    if (wrongField !== undefined) {
      typed[wrongField] = `wrong-${Math.random().toString(36).slice(2, 10)}`;
    }
    // A sign-in form's other fields, such as "remember me", are left as the app shows them.
    const fields = Object.fromEntries(
      Object.entries(spec.fields).filter(([key]) => key in credentials),
    );
    const form = await context.step(`open the ${spec.name}`, () =>
      openForm(context.driver, { ...spec, fields }, { faker: false, ...options }),
    );
    await context.step("fill the credentials", () => form.fill(typed));
    await context.step("submit", () => form.submit());
    await check(form);
  } catch (error) {
    throw masked(error, redactor);
  }
}

/** Waits for the error's text; fails when a sign of success shows, before it or with it. */
async function refused(
  form: FormDriver,
  spec: FormSpec,
  { field, error }: { readonly field: string; readonly error: TextMatch },
  timeout: number,
): Promise<void> {
  const signs = signsOf(form.driver, { text: error }, form.platform);
  const deadline = Date.now() + timeout;
  for (;;) {
    const shown = (await Promise.all(signs.map((sign) => sign.holds().catch(() => false)))).some(
      Boolean,
    );
    const accepted = await form.acceptedBy();
    if (accepted) {
      throw new FormAcceptedError(`${spec.name}: a wrong ${field} signed in: ${accepted}.`);
    }
    if (shown) return;
    if (Date.now() >= deadline) {
      throw new FormError(
        `${spec.name}: a wrong ${field} showed no error ${show(error)} within ${timeout} ms. The app did not sign in either.`,
      );
    }
    await sleep(250);
  }
}

function credentialProblems(spec: FormSpec, credentials: unknown): string[] {
  if (
    typeof credentials !== "object" ||
    credentials === null ||
    Object.keys(credentials).length === 0
  ) {
    return ['credentials: what to type in each field, e.g. { email: env("APP_EMAIL"), … }'];
  }
  return Object.entries(credentials).flatMap(([key, value]) => [
    ...(key in spec.fields
      ? []
      : [
          `credentials.${key}: the spec has no such field (fields: ${Object.keys(spec.fields).join(", ")})`,
        ]),
    ...(typeof value === "string" || isSecret(value) || isEnvRef(value)
      ? []
      : [`credentials.${key}: a string, a Secret or env("NAME")`]),
  ]);
}

/** The credentials, with those from the environment read now: every missing one at once. */
function resolved(credentials: Credentials, where: string): Record<string, string | Secret> {
  const values: Record<string, string | Secret> = {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(credentials)) {
    if (!isEnvRef(value)) {
      values[key] = value as string | Secret;
      continue;
    }
    const result = resolveEnvRef(value as EnvRef<string | Secret>, process.env);
    if (result.ok) values[key] = result.value;
    else problems.push(`credentials.${key}: ${result.message}`);
  }
  if (problems.length > 0) throw new FormError(`${where}: ${problems.join("; ")}.`);
  return values;
}

/** The error with every secret masked in its message and stack. */
function masked(error: unknown, redactor: Redactor): unknown {
  if (!(error instanceof Error)) return new Error(redactor.redact(String(error)));
  const message = redactor.redact(error.message);
  const stack = redactor.redact(error.stack ?? "");
  if (message === error.message && stack === (error.stack ?? "")) return error;
  const Kind = error instanceof FormAcceptedError ? FormAcceptedError : FormError;
  const copy = new Kind(message);
  copy.stack = stack;
  return copy;
}
