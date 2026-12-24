# @spectarum/appium

## 0.1.0

### Minor Changes

- First release. `appium({ apk: "./my-app.apk" })` is all the setup an app on an emulator needs. Runs `@spectarum/ui` form specs against Android apps through Appium and WebdriverIO:
  React Native, Flutter and native views, found by accessibility id first, then label, then text.
  `formSuite` registers on `@spectarum/vitest`; `openForm` drives one form by hand, with `tap`, `textOf` and `openLink` for the steps around it. Text, email,
  password and phone fields, checkboxes, switches, radios, selects (spinners and dropdowns that
  open a list), multiselects, files (through the system's file picker), colours, and dates and
  times (typed as a field's hint spells them, or picked in Android's date and time dialogs, its
  spinners, and Flutter's), with required, length, pattern and
  `when` rules; success by text, element, gone or a check of your own. Flutter apps need no
  Flutter driver: `Semantics(identifier:)` is found as the resource-id, an id on a wrapper finds the
  control inside it, and a failure says where Flutter loses an identifier. Fields below the screen
  are scrolled to, a case fails when the text it typed never reached its field, a failing case saves a screenshot and the page source, and with a `resource`,
  only a record the submission created is deleted. An edit form is opened
  by a deep link to a record made through the API, and the record is read back to check the edit
  saved. `offline`, `rotate`, `background`, `unsavedChanges` and `a11y` each add a case to a form, and
  `signInSuite` signs in through the app's own form and checks that a wrong password is refused, `signIn`
  signs the app in before another suite, and `tableSuite` and `detailSuite` run a `tableSpec` and a `detailSpec` against a list and a detail screen.
  Toasts are read, Android's photo picker is filled, `reset: "clear"` erases the app's data between
  cases, and a failing case also saves the device's log, names a crash, and with `video` keeps a
  recording. A spec's `scope` picks one form on a screen that shows several. `devices` runs the files on several devices at once, one per Vitest worker. iOS is
  not tested yet. See
  [Your first mobile test](https://spectarum.shamlo.dev/mobile/getting-started).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.2.0
  - @spectarum/ui@0.3.0
  - @spectarum/data@0.1.1
