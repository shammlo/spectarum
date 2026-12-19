import { register } from "@spectarum/playwright";
import orderNotes from "./notes.suite.ts";

// What notes.suite.ts asks for, as Playwright tests.
register({ orderNotes });
