import { appium, signIn } from "@spectarum/appium";
import { env } from "@spectarum/core";
import { signInForm } from "./account.forms.ts";

/** Where the release APK is once `pnpm mobile shop` has built it. */
const APK = "../demo-shop-app/app/android/app/build/outputs/apk/release/app-release.apk";

/** The store's app for its customers, on an Android emulator or device, through Appium. */
export const app = appium({ apk: process.env.APP_PATH ?? APK });

/** What the app's deep links start with: a spec's `url` goes after it. */
export const link = "spectarum-shop://app";

/** Signs Lena in, as she would, before a case that needs her account. */
export const asLena = signIn(signInForm, {
  email: env("CUSTOMER_EMAIL"),
  password: env.secret("CUSTOMER_PASSWORD"),
});
