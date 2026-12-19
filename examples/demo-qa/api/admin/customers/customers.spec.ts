import { register } from "@spectarum/playwright";
import customersSuite from "./customers.suite.ts";

// What customers.suite.ts asks for, as Playwright tests.
register({ customers: customersSuite });
