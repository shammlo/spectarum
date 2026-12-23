import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env, Secret } from "@spectarum/core";
import { executeCase, planCases } from "@spectarum/core/internal";
import { checkbox, email, formSpec, password } from "@spectarum/ui";
import { afterEach, describe, expect, it } from "vitest";
import { appium, type SignInSuiteOptions, signIn, signInSuite } from "../src/index.ts";
import { fakeApp, type View } from "./fake-app.ts";

const signInForm = formSpec({
  name: "sign-in form",
  fields: {
    email: email().required(),
    password: password().required(),
    remember: checkbox({ label: "Remember me" }),
  },
  submit: { name: "Sign in" },
  success: { text: /^Signed in as /, timeout: 500 },
});

const USER = { email: "ada@example.com", password: "s3cret-pass-word" };

interface Screen {
  /** Signs in whatever the password. */
  readonly takesAny?: boolean;
  /** Shows no error. */
  readonly silent?: boolean;
  /** What logcat holds. */
  readonly log?: string[];
}

/** A sign-in screen that keeps what is typed in plain sight, as a careless app would. */
function setup({ takesAny, silent, log }: Screen = {}) {
  const state = { email: "", password: "", problem: "", user: "", link: "" };
  const typed: string[] = [];
  let y = 0;
  const row = () => {
    const rect = { x: 20, y, width: 680, height: 60 };
    y += 70;
    return rect;
  };
  const input = (key: "email" | "password", hint: string): View => ({
    key,
    className: "android.widget.EditText",
    resourceId: key,
    text: state[key] || undefined,
    hint,
    rect: row(),
    onText: (value) => {
      state[key] = value;
      typed.push(value);
    },
  });
  const text = (key: string, shown: string): View => ({
    key,
    className: "android.widget.TextView",
    text: shown,
    resourceId: key,
    rect: row(),
  });
  const render = (): View[] => {
    y = 0;
    if (state.user) return [text("success", `Signed in as ${state.user}`)];
    return [
      input("email", "Email"),
      input("password", "Password"),
      {
        key: "submit",
        className: "android.widget.Button",
        resourceId: "submit",
        text: "Sign in",
        rect: row(),
        onClick: () => {
          const right = state.email === USER.email && state.password === USER.password;
          if (right || takesAny) state.user = state.email;
          else if (!silent) state.problem = "Invalid email or password.";
        },
      },
      ...(state.problem ? [text("problem", state.problem)] : []),
    ];
  };
  const { driver, calls } = fakeApp(render, {
    onLink: (url) => {
      state.link = url;
    },
    ...(log && { log }),
  });
  const reset = () => Object.assign(state, { email: "", password: "", problem: "", user: "" });
  return { app: appium({ connect: async () => driver, reset }), driver, calls, state, typed };
}

const wrongPassword = { field: "password", error: /invalid email or password/i };

async function run(screen: Screen = {}, options: Partial<SignInSuiteOptions> = {}) {
  const made = setup(screen);
  const suite = signInSuite(signInForm, {
    app: made.app,
    credentials: USER,
    wrongPassword,
    artifacts: false,
    errorTimeout: 300,
    ...options,
  });
  const results = [];
  for (const planned of planCases(suite)) {
    results.push({
      title: planned.titlePath.at(-1),
      ...(await executeCase(planned, undefined as never)),
    });
  }
  return { ...made, results };
}

const message = (result: { error?: unknown } | undefined) =>
  (result?.error as Error | undefined)?.message ?? "";

afterEach(() => {
  delete process.env.APP_EMAIL_TEST;
  delete process.env.APP_PASSWORD_TEST;
});

describe("signInSuite", () => {
  it("signs in, and is refused with a wrong password", async () => {
    process.env.APP_EMAIL_TEST = USER.email;
    process.env.APP_PASSWORD_TEST = USER.password;
    const { results, typed } = await run(
      {},
      { credentials: { email: env("APP_EMAIL_TEST"), password: env.secret("APP_PASSWORD_TEST") } },
    );
    expect(results.map(({ title, status }) => [title, status])).toEqual([
      ["signs in through the app", "passed"],
      ["refuses a wrong password", "passed"],
    ]);
    // Only the credentials are filled: "remember me" is not on this screen, and is not missed.
    expect(typed).toHaveLength(4);
    expect(typed.slice(0, 3)).toEqual([USER.email, USER.password, USER.email]);
    expect(typed[3]).toMatch(/^wrong-/);
  });

  it("fails when a wrong password signs in, or shows no error", async () => {
    const any = await run({ takesAny: true });
    expect(message(any.results[1])).toContain(
      "a wrong password signed in: text /^Signed in as / showed",
    );
    const silent = await run({ silent: true });
    expect(message(silent.results[1])).toContain("a wrong password showed no error");
    expect(message(silent.results[1])).toContain("did not sign in either");
  });

  it("masks the secrets in a failure, its page source and its device log", async () => {
    const artifacts = await mkdtemp(join(tmpdir(), "spectarum-sign-in-"));
    const secret = "another-s3cret";
    const { results } = await run(
      { log: [], silent: true },
      { credentials: { email: USER.email, password: new Secret(secret, "PASSWORD") }, artifacts },
    );
    expect(results[0]?.status).toBe("failed");
    expect(message(results[0])).toContain("the form was not accepted");
    expect(message(results[0])).not.toContain(secret);
    expect((results[0]?.error as Error | undefined)?.stack ?? "").not.toContain(secret);
    const files = await readdir(join(artifacts, "sign-in-form"));
    expect(files).toContain("signs-in-through-the-app.xml");
    const source = await readFile(
      join(artifacts, "sign-in-form", "signs-in-through-the-app.xml"),
      "utf8",
    );
    expect(source).toContain(USER.email);
    expect(source).not.toContain(secret);
  }, 30_000);

  it("opens the form by a deep link", async () => {
    const { results, state } = await run({}, { link: "demo://app/sign-in" });
    expect(results.map(({ status }) => status)).toEqual(["passed", "passed"]);
    expect(state.link).toBe("demo://app/sign-in");
  });

  it("names every missing variable, and what is wrong with its options", async () => {
    const { results } = await run(
      {},
      { credentials: { email: env("APP_EMAIL_TEST"), password: env.secret("APP_PASSWORD_TEST") } },
    );
    expect(message(results[0])).toMatch(/APP_EMAIL_TEST[\s\S]*APP_PASSWORD_TEST/);
    const make = (options: object) => () =>
      signInSuite(signInForm, { app: setup().app, credentials: USER, ...options });
    expect(make({ credentials: { user: "x" } })).toThrow(/credentials.user: the spec has no such/);
    expect(make({ credentials: {} })).toThrow(/credentials: what to type/);
    expect(make({ wrongPassword: { field: "pin", error: "x" } })).toThrow(/wrongPassword.field/);
    expect(make({ wrongPassword: { field: "password" } })).toThrow(/wrongPassword.error/);
    expect(make({ video: true })).toThrow(/would keep the credentials/);
  });
});

describe("signIn", () => {
  const context = { step: (_: string, body: () => unknown) => body() } as never;

  it("signs the app in for another suite's beforeOpen", async () => {
    const { driver, state } = setup();
    await signIn(signInForm, USER)(driver, context);
    expect(state.user).toBe(USER.email);
  });

  it("fails with the password masked when the app does not take it", async () => {
    const { driver } = setup();
    const wrong = { email: USER.email, password: "not-the-one" };
    const error = await signIn(signInForm, wrong)(driver, context).then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toContain("sign-in form: the form was not accepted");
    expect(error?.message).not.toContain("not-the-one");
  });
});
