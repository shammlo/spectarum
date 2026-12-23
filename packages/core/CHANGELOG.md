# @spectarum/core

## 0.2.0

### Minor Changes

- `boundaries: true` on `crudSuite` and `formSuite` checks that a value exactly at each limit is accepted:
  a name of 100 characters, a price of 0. The API must also store it whole, and a form's input must be
  long enough to type it. See
  [Values at the limit](https://spectarum.shamlo.dev/guides/invalid-cases#values-at-the-limit).
- `crudSuite(…, { ownership: true })` checks a user cannot reach another user's record. One user makes
  it; another with the same permissions must be refused each operation and action on it, and not find
  it in the lists. `as([...], { user: "ben" })` gives a second user with the same permissions. See
  [Records that belong to one user](https://spectarum.shamlo.dev/guides/permissions#records-that-belong-to-one-user).
- Two checks of limits. `pagination: { maxSize: 100 }` on a list or a table asks for one row more than a
  page may hold, which the API must refuse or cut to 100. `rateLimitCase` sends one request, such as a
  wrong password, until the API refuses it, and fails when it never does. Requests take `retry: false`,
  so a 429 can be tested on a platform that retries. See
  [Pages](https://spectarum.shamlo.dev/guides/suites#pages) and
  [Too many requests](https://spectarum.shamlo.dev/guides/permissions#too-many-requests).
- A persona may belong to a platform other than `access.platform`: `{ platform: "customer", auth: … }`. A shop
  can then test that one customer can't reach another's orders, beside its staff's permissions. A
  suite that names a persona, or users with chosen permissions, of another platform than its
  resource's is now an error: its requests went out with the default credentials. See
  [Accounts of another platform](https://spectarum.shamlo.dev/guides/permissions#accounts-of-another-platform).
  
  A resource's `cleanup` gets `platform(name)`, another platform's client, for records only another API
  may delete; `call` with an action of another platform now goes to that platform.
  
  `browser: { userAgent }` on a suite, or in a `matrix`, sets what the browser says it is. For API requests, a
  platform's `headers` already did: see
  [Which app is calling](https://spectarum.shamlo.dev/guides/configuration#which-app-is-calling-user-agent).
- `crudSuite(…, { protectedFields: true })` checks a request cannot set a field that is not its to set,
  such as `role`, `ownerId` or `createdAt` (mass assignment). Each field the response schema has and the
  body does not is added to a valid create, update and patch, which must refuse it or leave the field
  alone. See
  [Fields a request must not set](https://spectarum.shamlo.dev/guides/permissions#fields-a-request-must-not-set).
- `suites` in the config turns checks on for every suite at once, for the API and the web apart:
  `suites: { api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's own
  setting wins, `false` included. A suite that cannot be checked, such as one whose resource states no
  `permission`, is an error before its tests start. The keyboard check now reaches fields that come after
  many others, such as a hundred checkboxes. See
  [Checks for every suite](https://spectarum.shamlo.dev/guides/configuration#checks-for-every-suite).
- `versioned` on a resource says its API refuses a change made from an old version, by `ETag` and
  `If-Match`, or by a field: `versioned: { field: "version" }`. Update and patch each get a case where two
  people edit one record: the second change must be refused, and the first kept. See
  [Two people editing at once](https://spectarum.shamlo.dev/guides/test-plans#two-people-editing-at-once).

### Patch Changes

- Two list checks no longer fail on APIs that are right. "Counts its rows in its total" takes a 404 past the last
  page as the end of the list, and `ownership` orders a table by the API's own name for a field
  (`-created_at` for `-createdAt` with `requestKeys: "snake"`), as the list's own checks do.
- `sweep` takes a 404 for the page after the last as the end of the list, as Django REST Framework
  answers it. Before, the resource was reported as not read to the end and `report.ok` was `false`.
  See [Sweeping what earlier runs left](https://spectarum.shamlo.dev/guides/cleanup#sweeping-what-earlier-runs-left).
- A resource whose `path` ends in a slash (`/orders/`) has one on every address: `/orders/7/`, as Django
  expects. Before, such a path gave `/orders//7`. See
  [Resources](https://spectarum.shamlo.dev/guides/resources).
- Suites that never call your API, such as an app's forms, run without `configure()` and a setup file.
  `spectarum({ mobile: true })` in `vitest.config.ts` is for `@spectarum/appium`: one test file at a time,
  and two minutes a test. The app's session closes by itself when the test file ends.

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
