import { expect, type Page, test } from "@playwright/test";
import { env } from "@spectarum/core";
import { executeCase, planCases } from "@spectarum/core/internal";
import { type SignInSuiteOptions, signInSuite } from "../src/forms/index.js";
import { refuseRecording } from "../src/forms/sign-in-suite.js";
import { options, PASSWORD, serveLogin, spec } from "./login.js";

async function run(page: Page, leaky: boolean, given: SignInSuiteOptions = options) {
  const results = [];
  for (const planned of planCases(
    signInSuite(spec, { ...given, beforeOpen: (p) => serveLogin(p, leaky) }),
  )) {
    results.push(
      await executeCase(planned, undefined, {
        fixtures: { page, recording: { trace: "off", video: "off" } },
      }),
    );
  }
  return results.map((r) => [
    r.titlePath.at(-1),
    r.status,
    (r.error as Error | undefined)?.message,
  ]);
}

test("signs in through the login page, and refuses a wrong password", async ({ page }) => {
  expect(await run(page, false)).toEqual([
    ["signs in through the login page", "passed", undefined],
    ["refuses a wrong password", "passed", undefined],
  ]);
});

test("a failed sign-in never shows the password", async ({ page }) => {
  const [signedIn] = await run(page, true);
  expect(signedIn?.[1]).toBe("failed");
  const message = String(signedIn?.[2]);
  expect(message).toContain("login form: the form was not accepted");
  expect(message).toContain('"tried":"[redacted]"');
  expect(message).not.toContain(PASSWORD);
});

test("the suite refuses to run while the browser is recorded", () => {
  expect(() => refuseRecording("x", { trace: "retain-on-failure", video: { mode: "on" } })).toThrow(
    'x: this project records the browser (trace: "retain-on-failure", video: "on"), which would keep the credentials the case types.',
  );
  expect(() => refuseRecording("x", { trace: "off", video: { mode: "off" } })).not.toThrow();
  expect(() => refuseRecording("x", {})).not.toThrow();
});

test("the suite refuses credentials it cannot use", async ({ page }) => {
  expect(() =>
    signInSuite(spec, {
      credentials: { username: "x", password: 3 as never },
      wrongPassword: { field: "pin" },
    }),
  ).toThrow(
    /credentials.username: the spec has no such field.*credentials.password: a string, a Secret or env\("NAME"\).*wrongPassword.field/,
  );
  const missing = await run(page, false, {
    credentials: {
      email: env("SPECTARUM_E2E_NOT_SET"),
      password: env.secret("SPECTARUM_E2E_PASSWORD"),
    },
  });
  expect(missing[0]?.[2]).toBe(
    "signInSuite(login form): credentials.email: environment variable SPECTARUM_E2E_NOT_SET is not set.",
  );
});
