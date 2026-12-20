# @spectarum/core

## 0.1.0

### Minor Changes

- First release. A runner-agnostic engine for declarative API testing: platforms with `env()`
  config, secrets kept out of reports, and sign-in by login, bearer token or API key. Resources
  describe an API once, by operation, and give a typed client. `dependsOn` says what tests need,
  and the session creates it, picks it with `existing()`, and cleans it up, safely under
  parallel workers. Test plans and `crudSuite` generate happy, invalid, negative, permission and
  not-found cases from the resource's schemas; actions and flows hold the rest. Resources, actions and
  suites name any option they do not know, with the nearest known one. Error adapters read DRF,
  problem+json, NestJS/class-validator and common hand-rolled shapes; list checks take any ordering,
  filter and meta format; password fields get a case per rule. Permissions can be any one of several
  (`{ anyOf }`), unique values can be scoped to a parent, fields can be required together, and
  `crudSuite` handles discriminated union bodies branch by branch. `cleanup: false` keeps what
  tests create, in the config or on one resource. Assertions compare
  exactly unless a config or a call opts into leniency (`"10.50"` for `10.5`, `DRAFT` for `draft`). Platforms can retry rate-limited requests (`retry`, resending only what is safe to send twice) and set time budgets (`maxDurationMs`, also per operation); `allowedHosts` stops a run aimed at any other host, and redirects are followed only within the same origin. `auth.otp` signs in with a one-time code. `sweep` removes the records earlier runs left behind. A suite can run its cases one at a time (`serial`). `auth.basic` sends HTTP Basic auth. Platforms can be `readOnly`, run `hooks` on every request, choose their `redirect` mode, and spread and cap retries (`retry.jitter`, `retry.maxElapsedMs`). `allowedHosts` checks every request, with port rules. `redact` adds your own masked keys and patterns. `cleanup: { onlyMarked: true }` deletes only records holding a `unique()` value, `eventually` waits for what an API finishes later, and `sweep({ olderThan })` leaves runs in progress alone. Sign in with OAuth 2.0 client credentials (`auth.oauth2ClientCredentials`), a cookie session with its CSRF token (`auth.cookieSession`) or an API key in the query string, and renew a token before it expires (`refreshBeforeMs`). Platforms take `tls` (private CA, mutual TLS), a `proxy` and `maxConcurrency`, applied by `nodeTransport()` from `@spectarum/core/node`, and a test can add its own headers (`test.headers`). Lists page by number, offset or cursor (`pagination: { style, next, prev, total }`), and suites check the next and previous links and the total; `sweep` and `existing()` follow the same pages. Suites can fail responses with undescribed fields (`strict`), require response headers (`responseHeaders`), check `Idempotency-Key` replays, soft deletes and CORS preflights (`cors`). `cleanup: { concurrency }` deletes records in parallel, and `session.latency` gives p50 and p95 per operation. Suites take `browser` (viewport, locale, time zone, colour scheme, phone), which runners that give a page apply. `response.unwrap` takes a dotted path (`"data.data"`) for records wrapped more than once, and `data: false` turns generated data off. `crudSuite(resource)` takes its options as optional: without them it tests every operation the resource has.
  Every export has a doc comment, shown in the editor and in the reference pages; `env.secret`, `env.url` and the other `env` helpers now carry theirs into the published types.
  A resource with both `list` and `table` at the same request is an error that says to give the list its own `endpoint`, since it would test one endpoint twice.
  A resource's `list` defaults to `GET /list`, and its `table` to the collection, `GET /`; a list elsewhere gives its `endpoint`.
  A `date-range` filter with `day: true` sends its bounds as days. Start with [Getting started](https://spectarum.shamlo.dev/getting-started).
