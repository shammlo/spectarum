import { test } from "@playwright/test";
import { suite, testCase } from "@spectarum/core";
import { register } from "@spectarum/playwright";

test.describe("outer", () => {
  register({ nested: suite("nested", [testCase("third", () => {})]) });
});
