# @spectarum/appium

Runs [Spectarum](https://github.com/shammlo/spectarum) form, list and detail specs against mobile apps through
[Appium](https://appium.io) and [WebdriverIO](https://webdriver.io). The same `formSpec` a web
suite runs on Playwright fills, submits and checks a form in an Android app: React Native, Flutter
or native views.

> Early release (0.x). APIs may still change before 1.0. Android is supported; iOS is not tested
> yet.

The React Native and Flutter demo apps' suites pass on an Android 14 emulator. Apps built with native
views have run only on the simulated device this package's tests use, and no physical phone or other
Android version has been tried.

## Your first test

With an emulator running, Appium in another terminal (`npm i -g appium && appium driver install
uiautomator2 && appium`), and your app's release APK:

```bash
npm install --save-dev @spectarum/core @spectarum/data @spectarum/ui @spectarum/vitest @spectarum/appium webdriverio vitest
```

```ts
// vitest.config.ts
import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { ...spectarum({ mobile: true }) } });
```

```ts
// signup.test.ts
import { appium, formSuite } from "@spectarum/appium";
import { checkbox, email, formSpec, password } from "@spectarum/ui";
import { register } from "@spectarum/vitest";

const app = appium({ apk: "./my-app.apk" });

const signupForm = formSpec({
  name: "signup form",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    terms: checkbox().required(),
  },
  submit: { name: "Create account" },
  success: { text: "Account created" },
});

register([formSuite(signupForm, { app })]);
```

`npx vitest run` makes six tests of it: a correct form is accepted, and each rule, broken, shows an error
on its field. Fields are found by their identifier (React Native's `testID`, Flutter's
`Semantics(identifier: …)`, an Android resource id), else by their label.

## What is in it

| Export                                  | For                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `appium`                                | The app to test                                                                           |
| `formSuite`                             | A form and its rules, and with one option each: offline, rotation, leaving, accessibility |
| `signInSuite`, `signIn`                 | The sign-in form, and signing in before another suite                                     |
| `tableSuite`, `detailSuite`             | A list, and the screen of one item                                                        |
| `openForm`, `tap`, `textOf`, `openLink` | A test you write by hand                                                                  |

## Documentation

- [Your first mobile test](https://spectarum.shamlo.dev/mobile/getting-started): from nothing, step by step
- [How mobile testing works](https://spectarum.shamlo.dev/mobile/overview)
- [Forms](https://spectarum.shamlo.dev/mobile/forms), [signing in](https://spectarum.shamlo.dev/mobile/signing-in), [lists](https://spectarum.shamlo.dev/mobile/lists-and-detail-screens)
- [Identifiers](https://spectarum.shamlo.dev/mobile/identifiers): the names to give your app's elements
- [When a test fails](https://spectarum.shamlo.dev/mobile/troubleshooting): the messages, and their fixes
- [What is supported](https://spectarum.shamlo.dev/mobile/support), and what is not
- [The app and the device](https://spectarum.shamlo.dev/mobile/app-and-device), [several phones and device farms](https://spectarum.shamlo.dev/mobile/several-devices), [CI](https://spectarum.shamlo.dev/mobile/ci)

Mobile tests register `@spectarum/appium`'s element types: keep them in their own folder and tsconfig,
apart from Playwright tests.
