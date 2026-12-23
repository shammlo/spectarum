import { appium } from "@spectarum/appium";

/** Where the APK is once `flutter build apk --release` has run in app/. */
const APK = "app/build/app/outputs/flutter-apk/app-release.apk";

/**
 * The Flutter demo app, on the emulator or device that is connected: no Flutter driver and no
 * special build. Flutter's `Semantics(identifier: …)` shows to Appium as each element's resource id.
 */
export const app = appium({ apk: process.env.APP_PATH ?? APK });
