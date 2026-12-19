import { register } from "@spectarum/playwright";
import staff from "./staff.suite.ts";

// What staff.suite.ts asks for, as Playwright tests. Hand-written staff tests go here too.
register({ staff });
