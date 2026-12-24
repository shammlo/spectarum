import { appium } from "@spectarum/appium";

/** Where the APK is once `npm run prebuild && npm run apk` has run in app/. */
const APK = "app/android/app/build/outputs/apk/release/app-release.apk";

/** The demo app, on the emulator or device that is connected. */
export const app = appium({ apk: process.env.APP_PATH ?? APK });
