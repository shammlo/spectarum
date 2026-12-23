# Your first mobile test

The smallest Spectarum project for an Android app: one form, six tests, four short files. It is the code
of [Your first mobile test](https://spectarum.shamlo.dev/mobile/getting-started), which explains every line.

| File                    | Its job                              |
| ----------------------- | ------------------------------------ |
| `vitest.config.ts`      | Tells the test runner this is mobile |
| `mobile/app.ts`         | Says which app to test               |
| `forms/signup.form.ts`  | Describes the form                   |
| `mobile/signup.test.ts` | Turns the form into tests            |

It tests the signup form of the [React Native demo](../demo-mobile-rn). Copy that app's APK here as
`my-app.apk` (`pnpm mobile rn` builds it), then, with an emulator and `appium` running:

```bash
pnpm test:mobile
```
