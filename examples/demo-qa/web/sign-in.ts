import type { SuiteSignIn } from "@spectarum/playwright/forms";

/**
 * How form suites sign the browser in: through the API, with the token stored where the demo app
 * keeps it. Every page's spec uses it.
 */
export const signIn: SuiteSignIn = { storage: "sessionStorage", key: "spectarum-demo-token" };
