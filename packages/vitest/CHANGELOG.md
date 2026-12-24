# @spectarum/vitest

## 0.2.0

### Minor Changes

- `suites` in the config turns checks on for every suite at once, for the API and the web apart:
  `suites: { api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's own
  setting wins, `false` included. A suite that cannot be checked, such as one whose resource states no
  `permission`, is an error before its tests start. The keyboard check now reaches fields that come after
  many others, such as a hundred checkboxes. See
  [Checks for every suite](https://spectarum.shamlo.dev/guides/configuration#checks-for-every-suite).
- Suites that never call your API, such as an app's forms, run without `configure()` and a setup file.
  `spectarum({ mobile: true })` in `vitest.config.ts` is for `@spectarum/appium`: one test file at a time,
  and two minutes a test. The app's session closes by itself when the test file ends.

### Patch Changes

- `crudSuite(…, { ownership: true })` checks a user cannot reach another user's record. One user makes
  it; another with the same permissions must be refused each operation and action on it, and not find
  it in the lists. `as([...], { user: "ben" })` gives a second user with the same permissions. See
  [Records that belong to one user](https://spectarum.shamlo.dev/guides/permissions#records-that-belong-to-one-user).
- Updated dependencies
  - @spectarum/core@0.2.0
  - @spectarum/data@0.1.1

## 0.1.0

### Minor Changes

- First release. Runs Spectarum suites on Vitest, the same suite files Playwright runs, and gives
  hand-written tests the same fixtures. Suites with `serial` run their cases one at a time. API calls go through `nodeTransport()`, so a platform's `tls` and `proxy` apply. `latency: true` prints p50 and p95 response times per operation when the run ends. Generated test data is on by default: with `@spectarum/data` installed, payloads are built from each resource's schema without `data` in the config. `.env` files next to the config are read before tests start (`envFiles: false` skips them). See [Running on Vitest](https://spectarum.shamlo.dev/runners/vitest).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.1.0
  - @spectarum/data@0.1.0
