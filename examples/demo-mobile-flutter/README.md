# Demo: a Flutter app, tested through Appium

The signup, sign-in, category, edit-category and visit forms of the [React Native demo](../demo-mobile-rn),
and its categories list and detail screen, built in Flutter, and tested with **the same specs**:
the suites here import them from that example unchanged. What differs is how the app is built:

- the signup form's seats are a `DropdownButton`, and its start date is Flutter's `showDatePicker`;
- the visit form adds `showTimePicker`, and picks both its files in the system's file picker,
  through the `file_selector` package;
- a category's row shows its Delete once it is swiped to the left;
- the category form asks before Back drops what was typed in a dialog of Flutter's own;
- the edit screen opens from the deep link `spectarum-demo://app/categories/<id>/edit`, which the
  manifest declares and Flutter hands to the app's routes.

Appium drives the app with the UiAutomator2 driver, as it drives any Android app: no Flutter
driver, no special build, nothing added to the app but `Semantics(identifier: …)`.

| Path               | What                                                         |
| ------------------ | ------------------------------------------------------------ |
| `app/`             | The Flutter app (Android), with its widget tests             |
| `mobile/`          | The suites, run on Vitest, and the Appium session they share |
| `with-demo-api.ts` | Runs the suites with the demo API on port 4010               |
| `scripts/e2e.sh`   | Starts Appium and runs the suites on an emulator that is up  |

## Identifiers in Flutter

Flutter 3.19 and later pass `Semantics(identifier: "email")` to Android as the element's
`resource-id`, where Appium finds it. The app wraps each control in one:

```dart
Semantics(identifier: 'email', child: TextField(...))
Semantics(identifier: 'email-error', child: Text('Enter your email'))
Semantics(identifier: 'submit', child: FilledButton(...))
```

`app/test/identifiers_test.dart` reads Flutter's semantics tree, which is what Flutter hands to
Android and so what Appium sees, to show where an identifier lands and where it is lost:

| Where the identifier is                                | What Appium sees                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| Around a `TextField`                                   | The text field itself has the id                                      |
| Around a button, `CheckboxListTile` or `RadioListTile` | A wrapper has the id, with the control inside; taps reach it          |
| Inside `MergeSemantics`                                | The merged node keeps the id                                          |
| Under `ExcludeSemantics`                               | Nothing: the id and the text are gone                                 |
| Behind a modal barrier (a dialog, a loading overlay)   | Nothing until the barrier goes                                        |
| On an `InputDecoration`'s `errorText`                  | No id: the message is the field's hint, with no identifier of its own |
| A `Key` or `ValueKey`                                  | No id: keys stay inside Flutter                                       |
| Inside a platform view (a native map, a web view)      | The native view's own elements, not Flutter's (not tested here)       |

`@spectarum/appium` handles the wrapper case: it types into the text field inside an element that
has the id, and checks the checkbox or radio inside one. When nothing has the id, it falls back
to the field's label and to the control after a text that reads like it, and its failure says
which of the cases above to look for. Error messages without an id are read from the new text
just below their field.

A `DropdownButton` draws each item's widget in its closed button too, so the app gives it a
`selectedItemBuilder` without identifiers: each `seats-<option>` id is then on the open list only.
`app/test/pickers_test.dart` checks that, and what the driver meets in `showDatePicker`: a
"Switch to input" tooltip, and a text field labelled "Enter Date" that takes `mm/dd/yyyy`.

The app also calls `SemanticsBinding.instance.ensureSemantics()` at start. Android builds
Flutter's accessibility tree only while an accessibility service asks for it; UiAutomator2 is
one, and this keeps the tree there from the first frame whatever connects first.

## Run it

From the repository root, one command does it all on this machine:

```bash
pnpm mobile flutter                # or: pnpm mobile all, and --rebuild to build the APK again
```

It checks for what is needed below and says how to get anything missing. It uses a connected
device or a running emulator, else starts one (`spectarum-api34`, made if the Android 34 system
image is installed) and stops it at the end; `--keep-emulator` leaves it running. It builds the
APK when there is none, then runs `scripts/e2e.sh`. `--only signup` runs that suite alone: with
`--keep-emulator`, the quickest way to try a change to a spec or to `@spectarum/appium` (build the
packages first, with `pnpm build`).

Step by step instead:

You need Flutter 3.19 or later (CI uses 3.50.1), the Android SDK, JDK 17, an emulator, and Appium
with the UiAutomator2 driver:

```bash
npm install -g appium@4.0.2
appium driver install uiautomator2@10.4.1

pnpm install && pnpm build                       # from the repository root

cd examples/demo-mobile-flutter/app
flutter test                                     # the widget tests, no device needed
flutter build apk --release                      # build/app/outputs/flutter-apk/

cd ..                                            # with an emulator running:
./scripts/e2e.sh
```

The app reaches the demo API at `http://10.0.2.2:4010`, the emulator's name for the machine it
runs on; build with `--dart-define=API_URL=…` to point it elsewhere. In CI,
`.github/workflows/mobile.yml` runs the widget tests, builds the APK and runs the suites on an
emulator, on pull requests labelled `mobile` or by hand.
