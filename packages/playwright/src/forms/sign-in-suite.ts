import { type Locator, type Page, test } from "@playwright/test";
import {
  type EnvRef,
  isSensitiveKey,
  Redactor,
  Secret,
  type TestSuite,
  testCase,
} from "@spectarum/core";
import { isEnvRef, isSecret, rejectUnknown, resolveEnvRef } from "@spectarum/core/internal";
import type { FormSpec } from "@spectarum/ui";
import { FormAcceptedError, type FormDriver, openForm } from "./driver.js";
import { FormError } from "./locate.js";
import { PAGE_SETUP_KEYS, type PageSetupOptions, pageSuite, setUpPage } from "./page-setup.js";
import { showing } from "./success.js";
import { type FormCaseContext, pageOf, withSkips } from "./suite-shared.js";

/** A credential: as is, a `Secret`, or read from the environment when the case runs. */
export type Credential = string | Secret | EnvRef<string> | EnvRef<Secret>;

/** What `signInSuite` takes: the credentials to type, and what a wrong password shows. */
export interface SignInSuiteOptions extends PageSetupOptions {
  /** The suite's title. Defaults to the spec's name: "login form". */
  readonly title?: string;
  /**
   * What to type in each field, by the spec's field names:
   * `{ email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") }`. Secrets, and fields
   * named like secrets, are filled without showing in the report, and masked in failures.
   */
  readonly credentials: Readonly<Record<string, Credential>>;
  /**
   * Adds "refuses a wrong password": the same credentials with `field` changed, which must show
   * an error and not sign in. `error` is what the page says; any alert by default.
   */
  readonly wrongPassword?: { readonly field: string; readonly error?: string | RegExp };
  /** Cases to skip, by title, each with the reason. */
  readonly skip?: Readonly<Record<string, string>>;
  /** Tags for every case. */
  readonly tags?: readonly string[];
  /** Run its cases one after another, never side by side. */
  readonly serial?: boolean;
  /** Runs before the login page opens: clear storage, accept a consent banner. */
  beforeOpen?(page: Page, context: FormCaseContext): unknown;
}

const KEYS = {
  title: 1,
  credentials: 1,
  wrongPassword: 1,
  skip: 1,
  tags: 1,
  serial: 1,
  beforeOpen: 1,
  ...PAGE_SETUP_KEYS,
} satisfies Record<keyof SignInSuiteOptions, unknown>;

export const SIGN_IN_CASE = "signs in through the login page";
export const WRONG_PASSWORD_CASE = "refuses a wrong password";

const ALERT = '[role="alert"], [role="status"], [aria-live]:not([aria-live="off"])';

/**
 * Signs in through the app's real login page, as a user does, with credentials from the
 * environment: **signs in through the login page** (the spec's `success` shows), and with
 * `wrongPassword`, **refuses a wrong password**.
 *
 * Built to hold real credentials: secret values are set without Playwright showing them in the
 * report's steps, and failures mask them. A trace or video would still keep what the page is
 * given, so the cases refuse to run while the project records either: run the suite in a
 * project of its own with `trace: "off"` and `video: "off"`.
 *
 * @example
 * register([
 *   signInSuite(loginForm, {
 *     credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") },
 *     wrongPassword: { field: "password", error: /invalid credentials/i },
 *   }),
 * ]);
 */
export function signInSuite(spec: FormSpec, options: SignInSuiteOptions): TestSuite {
  const where = `signInSuite(${spec.name})`;
  rejectUnknown(where, options, KEYS);
  const problems: string[] = [];
  if (spec.url === undefined) problems.push("the spec has no url: where the login page is");
  const credentials = options.credentials;
  if (
    typeof credentials !== "object" ||
    credentials === null ||
    Object.keys(credentials).length === 0
  ) {
    problems.push('credentials: what to type in each field, e.g. { email: env("ADMIN_EMAIL"), … }');
  } else {
    for (const [key, value] of Object.entries(credentials)) {
      if (!(key in spec.fields)) {
        problems.push(
          `credentials.${key}: the spec has no such field (fields: ${Object.keys(spec.fields).join(", ")})`,
        );
      }
      if (typeof value !== "string" && !isSecret(value) && !isEnvRef(value)) {
        problems.push(`credentials.${key}: a string, a Secret or env("NAME")`);
      }
    }
  }
  const wrong = options.wrongPassword;
  if (
    wrong !== undefined &&
    !(typeof wrong?.field === "string" && wrong.field in (credentials ?? {}))
  ) {
    problems.push('wrongPassword.field: one of the credentials, e.g. "password"');
  }
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);

  const cases = [
    testCase(SIGN_IN_CASE, (context) =>
      attempt(spec, options, context, where, undefined, async (form) => {
        await context.step("expect to be signed in", () => form.expectAccepted());
      }),
    ),
  ];
  if (wrong) {
    cases.push(
      testCase(WRONG_PASSWORD_CASE, (context) =>
        attempt(spec, options, context, where, wrong.field, async (form, page) => {
          const before = new Set(await showing(page, form.success, form.frame));
          await context.step("expect an error, and not to be signed in", async () => {
            const shown =
              wrong.error === undefined
                ? page.locator(ALERT).filter({ hasText: /\S/ })
                : page.getByText(wrong.error);
            await shown.first().waitFor({ state: "visible", timeout: 10_000 });
            const success = (await showing(page, form.success, form.frame)).filter(
              (sign) => !before.has(sign),
            );
            if (success.length > 0) {
              throw new FormAcceptedError(
                `${spec.name}: a wrong ${wrong.field} signed in (${success.join(", ")}).`,
              );
            }
          });
        }),
      ),
    );
  }
  return pageSuite(
    options.title ?? spec.name,
    withSkips(cases, options.skip, where),
    options,
    where,
  );
}

/** Opens the login page, fills the credentials (one of them wrong), submits, then checks. */
async function attempt(
  spec: FormSpec,
  options: SignInSuiteOptions,
  context: Parameters<Parameters<typeof testCase>[1]>[0],
  where: string,
  wrongField: string | undefined,
  check: (form: FormDriver, page: Page) => Promise<void>,
): Promise<void> {
  const page = pageOf(context, where);
  const full = { ...context, page } as FormCaseContext;
  const redactor = new Redactor();
  refuseRecording(where, context.fixtures.recording ?? playwrightUse());
  try {
    const values = resolveCredentials(options.credentials, where);
    for (const [key, value] of Object.entries(values)) {
      if (isSecret(value) || isSensitiveKey(key) || spec.fields[key]?.kind === "password") {
        redactor.add(isSecret(value) ? value : new Secret(value, key));
      }
    }
    await options.beforeOpen?.(page, full);
    await setUpPage(page, options);
    const form = await context.step(`open the ${spec.name}`, () => openForm(page, spec, {}));
    await context.step("fill the credentials", async () => {
      for (const [key, value] of Object.entries(values)) {
        const control = await form.field(key);
        if (key === wrongField) {
          await quietFill(control, `wrong-${Math.random().toString(36).slice(2, 10)}`);
        } else if (
          isSecret(value) ||
          isSensitiveKey(key) ||
          spec.fields[key]?.kind === "password"
        ) {
          await quietFill(control, isSecret(value) ? value.reveal() : value);
        } else {
          await control.fill(value);
        }
      }
    });
    await context.step("submit", () => form.submit());
    await check(form, page);
  } catch (error) {
    throw masked(error, redactor);
  }
}

/**
 * Throws when the running Playwright test records a trace or a video: either would keep the
 * credentials the case types. Outside Playwright there is nothing to check.
 */
export function refuseRecording(where: string, use: unknown): void {
  if (use === undefined) return;
  const modeOf = (option: unknown) =>
    typeof option === "string"
      ? option
      : typeof option === "object" && option !== null
        ? String((option as { mode?: unknown }).mode ?? "off")
        : "off";
  const { trace, video } = use as { trace?: unknown; video?: unknown };
  const recording = [
    ...(modeOf(trace) !== "off" ? [`trace: "${modeOf(trace)}"`] : []),
    ...(modeOf(video) !== "off" ? [`video: "${modeOf(video)}"`] : []),
  ];
  if (recording.length > 0) {
    throw new FormError(
      `${where}: this project records the browser (${recording.join(", ")}), which would keep the credentials the case types. Run the suite in a project of its own with trace: "off" and video: "off".`,
    );
  }
}

/** The running Playwright project's options (without `test.use`), or `undefined` outside one. */
function playwrightUse(): unknown {
  try {
    return test.info().project.use;
  } catch {
    return undefined;
  }
}

function resolveCredentials(
  credentials: SignInSuiteOptions["credentials"],
  where: string,
): Record<string, string | Secret> {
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

/**
 * Sets an input's value the way typing does (the framework hears an input event), but through
 * `evaluate`, whose step in the report does not show its arguments, as `fill` would.
 */
async function quietFill(control: Locator, value: string): Promise<void> {
  const input = (await control.evaluate((el) => el.matches("input, textarea")))
    ? control
    : control.locator("input, textarea").first();
  await input.focus();
  await input.evaluate((element, text) => {
    const el = element as HTMLInputElement | HTMLTextAreaElement;
    const proto = Object.getPrototypeOf(el) as object;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

/** The error with every credential masked in its message and stack. */
function masked(error: unknown, redactor: Redactor): unknown {
  if (!(error instanceof Error)) return new Error(redactor.redact(String(error)));
  const message = redactor.redact(error.message);
  if (message === error.message && !redactor.redact(error.stack ?? "").includes("[redacted]"))
    return error;
  const copy = new (error instanceof FormError ? FormError : Error)(message);
  copy.stack = redactor.redact(error.stack ?? "");
  return copy;
}
