---
"@spectarum/vitest": minor
"@spectarum/core": patch
---

Suites that never call your API, such as an app's forms, run without `configure()` and a setup file.
`spectarum({ mobile: true })` in `vitest.config.ts` is for `@spectarum/appium`: one test file at a time,
and two minutes a test. The app's session closes by itself when the test file ends.
