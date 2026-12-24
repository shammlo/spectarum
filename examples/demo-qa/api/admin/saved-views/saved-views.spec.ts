import { register } from "@spectarum/playwright";
import savedViewsSuite from "./saved-views.suite.ts";

// What saved-views.suite.ts asks for, as Playwright tests.
register({ savedViews: savedViewsSuite });
