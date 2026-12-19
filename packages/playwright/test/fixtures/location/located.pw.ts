import { suite, testCase } from "@spectarum/core";
import { register } from "@spectarum/playwright";

// The generated tests below must point at the register(…) line, not at register.ts.
register({
  located: suite("located", [testCase("first", () => {}), testCase("second", () => {})]),
});
