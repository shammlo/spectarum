import type { FormApi } from "./driver.js";

declare module "@spectarum/ui" {
  /**
   * Located controls are WebdriverIO elements, locator functions start from the session, and
   * value functions also get the session and the API. A program registers one runner: keep
   * mobile tests in their own folder and tsconfig, apart from Playwright's.
   */
  interface Register {
    readonly control: WebdriverIO.Element;
    readonly root: WebdriverIO.Browser | WebdriverIO.Element;
    readonly context: { readonly driver: WebdriverIO.Browser; readonly api: FormApi };
  }
}

export type { A11yOptions } from "./a11y.js";
export {
  type AppiumOptions,
  appium,
  type MobileApp,
  type OpenOptions,
  type RemoteOptions,
} from "./app.js";
export { type Link, openLink } from "./deep-link.js";
export {
  type FilledField,
  type FormApi,
  FormDriver,
  type FormOptions,
  openForm,
} from "./driver.js";
export { FormAcceptedError, FormError, UnsupportedError } from "./errors.js";
export type { BackgroundOptions, OfflineOptions, UnsavedChangesOptions } from "./extra-cases.js";
export type { ErrorReading, FieldErrorReport } from "./field-errors.js";
export type { Platform, TextMatch } from "./selectors.js";
export {
  type Credential,
  type Credentials,
  type SignInSuiteOptions,
  signIn,
  signInSuite,
} from "./sign-in.js";
export { shown, type Target, tap, textOf } from "./steps.js";
export { IDS } from "./strategies.js";
export {
  type FormSuiteOptions,
  formSuite,
  type MobileCaseContext,
  type ScriptedCase,
} from "./suite.js";
export {
  detailSuite,
  type ScreenSuiteOptions,
  type TableSuiteOptions,
  tableSuite,
} from "./table.js";
export { unsupportedIn } from "./unsupported.js";
