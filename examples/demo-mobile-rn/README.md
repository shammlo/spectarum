# Demo: a React Native app, tested through Appium

A small [Expo](https://expo.dev) app with forms and lists, and the Spectarum suites that test them on an
Android emulator through [`@spectarum/appium`](../../packages/appium):

- the **signup form** of the web demos: email, a password of 8 or more, plan Free or Team, a
  company when Team, seats from a dropdown, a start date typed as YYYY-MM-DD (2024 to 2030), the
  terms, "Create account", then "Account created";
- a **category form** behind the "New category" link, which saves through the demo API, and asks
  before Back drops what was typed. Its suite also runs the offline, rotate, background, unsaved
  changes and accessibility cases;
- a **visit form** behind the "Book a visit" link, with the kinds of field the others don't have:
  Android's date and time dialogs, one after the other for the reminder, a number, topics to tick, a
  colour, a switch, a PDF from the system's file picker and a picture from its photo picker. Once
  booked, it lists what it was given, which the suite compares with what it filled;
- the **sign-in form**, opened by `spectarum-demo://app/sign-in`: the demo API checks the email and
  password. Its suite signs in, and is refused with a wrong password;
- the **products list**, opened by `spectarum-demo://app/products`: filtered by status, with a Delete
  that a long press on a row shows;
- the **categories list** and a category's **detail screen**, opened by
  `spectarum-demo://app/categories` and `/categories/<id>`: search, open a row, delete with a
  confirmation;
- a category's **edit screen**, opened by the deep link `spectarum-demo://app/categories/<id>/edit`
  (the app's `scheme` in `app.json`), which loads the category and saves the edit with PUT. Its
  suite makes the category through the demo API for each case, opens the link, and reads the
  category back after the valid case.

Every field, error and button has a `testID` (`email`, `email-error`, `plan-team`, `seats`,
`seats-up-to-5`, `submit`, `success`), so the specs in [forms/](forms) say nothing about where
things are. The dropdown is a few views of the app's own (no library): its control's
accessibility label is the chosen option, so it reads as the choice.

| Path                        | What                                                                 |
| --------------------------- | -------------------------------------------------------------------- |
| `app/`                      | The Expo app, with its own npm lockfile (outside the pnpm workspace) |
| `forms/`                    | The form specs                                                       |
| `screens/`                  | The specs of the lists and the detail screen                         |
| `mobile/`                   | The suites, run on Vitest, and the Appium session they share         |
| `resources/`, `spectarum.*` | The demo API's categories and products, for the forms and lists      |
| `with-demo-api.ts`          | Runs the suites with the demo API on port 4010                       |
| `scripts/e2e.sh`            | Starts Appium and runs the suites on an emulator that is up          |

## Run it

From the repository root, one command does it all on this machine:

```bash
pnpm mobile rn                # or: pnpm mobile all, and --rebuild to build the APK again
```

It checks for what is needed below and says how to get anything missing. It uses a connected
device or a running emulator, else starts one (`spectarum-api34`, made if the Android 34 system
image is installed) and stops it at the end; `--keep-emulator` leaves it running. It builds the
APK when there is none, then runs `scripts/e2e.sh`. `--only signup` runs that suite alone: with
`--keep-emulator`, the quickest way to try a change to a spec or to `@spectarum/appium` (build the
packages first, with `pnpm build`).

Step by step instead:

You need the Android SDK, JDK 17, an emulator, and Appium with the UiAutomator2 driver:

```bash
npm install -g appium@4.0.2
appium driver install uiautomator2@10.4.1

pnpm install && pnpm build                       # from the repository root

cd examples/demo-mobile-rn/app
npm ci
npm run prebuild                                 # writes android/
npm run apk                                      # android/app/build/outputs/apk/release/

cd ..                                            # with an emulator running:
./scripts/e2e.sh
```

The app reaches the demo API at `http://10.0.2.2:4010`, which is the emulator's name for the
machine it runs on. To point it elsewhere, set `EXPO_PUBLIC_API_URL` before `npm run prebuild`.
`APP_PATH` changes where the suites look for the APK. They expect Appium at `http://127.0.0.1:4723`.

In CI, `.github/workflows/mobile.yml` builds the APK and runs the suites on an emulator, on pull
requests labelled `mobile` or by hand.
