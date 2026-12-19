import type { FrameLocator, Locator, Page } from "@playwright/test";
import type { FormApi } from "./form-options.js";

declare module "@spectarum/ui" {
  /** Located controls are Playwright locators; value functions also get the page and the API. */
  interface Register {
    readonly control: Locator;
    readonly root: Page | FrameLocator | Locator;
    readonly context: { readonly page: Page; readonly api: FormApi };
  }
}

export { type A11yOptions, expectAccessible, type Impact } from "./a11y.js";
export type { Shape } from "./controls.js";
export { FormAcceptedError, FormDriver, openForm } from "./driver.js";
export type { ErrorReading, FieldErrorReport } from "./errors.js";
export type { FilledField, FormApi, FormOptions } from "./form-options.js";
export {
  FormError,
  type Root,
} from "./locate.js";
export {
  type ClockOptions,
  type MockAnswer,
  type Mocks,
  mockRoutes,
  type PageSetupOptions,
} from "./page-setup.js";
export { type BrowserSession, signIn } from "./sign-in.js";
export {
  type Credential,
  type SignInSuiteOptions,
  signInSuite,
} from "./sign-in-suite.js";
export {
  type FormSuiteOptions,
  formSuite,
  type ScriptedCase,
} from "./suite.js";
export type { FormCaseContext, SuiteSignIn } from "./suite-shared.js";
export { detailSuite, expectToast, type PageSuiteOptions, tableSuite } from "./table.js";
