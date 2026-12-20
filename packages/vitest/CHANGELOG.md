# @spectarum/vitest

## 0.1.0

### Minor Changes

- First release. Runs Spectarum suites on Vitest, the same suite files Playwright runs, and gives
  hand-written tests the same fixtures. Suites with `serial` run their cases one at a time. API calls go through `nodeTransport()`, so a platform's `tls` and `proxy` apply. `latency: true` prints p50 and p95 response times per operation when the run ends. Generated test data is on by default: with `@spectarum/data` installed, payloads are built from each resource's schema without `data` in the config. `.env` files next to the config are read before tests start (`envFiles: false` skips them). See [Running on Vitest](https://spectarum.shamlo.dev/runners/vitest).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.1.0
  - @spectarum/data@0.1.0
