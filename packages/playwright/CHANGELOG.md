# @spectarum/playwright

## 0.3.0

### Minor Changes

- `boundaries: true` on `crudSuite` and `formSuite` checks that a value exactly at each limit is accepted:
  a name of 100 characters, a price of 0. The API must also store it whole, and a form's input must be
  long enough to type it. See
  [Values at the limit](https://spectarum.shamlo.dev/guides/invalid-cases#values-at-the-limit).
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
- `suites` in the config turns checks on for every suite at once, for the API and the web apart:
  `suites: { api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's own
  setting wins, `false` included. A suite that cannot be checked, such as one whose resource states no
  `permission`, is an error before its tests start. The keyboard check now reaches fields that come after
  many others, such as a hundred checkboxes. See
  [Checks for every suite](https://spectarum.shamlo.dev/guides/configuration#checks-for-every-suite).

### Patch Changes

- `crudSuite(…, { ownership: true })` checks a user cannot reach another user's record. One user makes
  it; another with the same permissions must be refused each operation and action on it, and not find
  it in the lists. `as([...], { user: "ben" })` gives a second user with the same permissions. See
  [Records that belong to one user](https://spectarum.shamlo.dev/guides/permissions#records-that-belong-to-one-user).
- A resource whose `path` ends in a slash (`/orders/`) has one on every address: `/orders/7/`, as Django
  expects. Before, such a path gave `/orders//7`. See
  [Resources](https://spectarum.shamlo.dev/guides/resources).
- Updated dependencies
  - @spectarum/core@0.2.0
  - @spectarum/ui@0.3.0
  - @spectarum/data@0.1.1

## 0.2.0

### Minor Changes

- Text fields take `notBlank()`, which adds "rejects blank name": a value of spaces only, which browsers let through `required`. `matches("password")` makes a field equal another (a password's confirmation): the valid fill copies that field, and "rejects confirm that does not match password" changes one character. `when` also takes `not`, `in`, `filled` and `empty`, besides `is`. See [Blank values and matching fields](https://spectarum.shamlo.dev/web/forms#blank-values-and-matching-fields) and [Conditional fields](https://spectarum.shamlo.dev/web/forms#conditional-fields).
- Forms inside an iframe. A form spec's `frame` names the iframe, with a CSS selector (`"iframe[name=payment]"`) or a locate (`{ title: "Secure payment" }`), and the fields, their errors, the submit button and the lists a select opens are looked for inside it. Success shows inside the frame or on the page around it. A frame that never loads fails as one, naming it. See [Forms in an iframe](https://spectarum.shamlo.dev/web/selects-files-dialogs#forms-in-an-iframe), and the [React example](https://spectarum.shamlo.dev/web/react-example#a-form-inside-an-iframe) for one in a real app.
- `formSuite` takes `unsafeText`, which adds "shows unsafe text as text": text that runs if a page treats it as HTML (`<img src=x onerror=…>`) is saved through the form's plain text fields, and must not run, on the form's page and on `shownAt`, where it must show as text. See [More cases](https://spectarum.shamlo.dev/web/forms-on-playwright#more-cases).

### Patch Changes

- Table suites wait for the table to fetch its rows again after a filter or a range is filled, so rows shown before the filter no longer pass the check. A column's position is read again on each check, so a column a table adds late (a checkbox column once permissions load) no longer makes a check read the wrong column. See [Tables and detail pages](https://spectarum.shamlo.dev/web/tables-and-detail-pages).
- Updated dependencies
  - @spectarum/ui@0.2.0

## 0.1.0

### Minor Changes

- First release. Runs Spectarum suites on Playwright Test and gives hand-written tests the same
  fixtures. Every request shows in the trace viewer, and a failed test names the seed to replay it
  and any record it left behind. Fills and checks forms from `@spectarum/ui` specs, with a suite per
  form, and tests data table and detail pages with `tableSuite` and `detailSuite`: search, filters,
  sorting, pages, row actions with a confirm dialog, and what each permission shows or hides. An edit
  form opens from its row's actions menu when the spec names it (`open.menu`). Browser
  validation errors are checked by validity state, so tests pass in any browser language. A number
  input that refuses an invalid value as it is typed passes that case, saying what it holds. Runners wait for a spec's `ready` element after opening its page, or for the refusal when the user is refused. The browser's `baseURL` is checked against `allowedHosts`. Table and detail suites take `beforeOpen` and `afterLoad` hooks, form suites `afterLoad`, and every suite `serial`. Form, table and detail suites can add an accessibility case with axe (`a11y`). API calls go through `nodeTransport()`, so a platform's `tls` and `proxy` apply. `latency: true` prints p50 and p95 response times per operation when the run ends, and `requestLog` sets how much of each body the request log shows (`maxBody`) and attaches it as a masked HAR file (`har: true`). Form, table and detail suites take `browser` and a `matrix` of browsers (mobile, RTL and others), a fixed `clock` and request `mock`s. Form suites add server error, unsaved changes, keyboard and visual snapshot cases; table suites add column toggle, CSV export, bulk delete, row count and kept search cases; `signInSuite` signs in through the real login page, with credentials masked. Generated test data is on by default: with `@spectarum/data` installed, payloads are built from each resource's schema without `data` in the config. `.env` files next to the config are read before tests start (`envFiles: false` skips them). Component libraries that keep a hidden native input beside each control (Base UI, shadcn/ui) work as they are: the visible control is clicked, the hidden input's validity is read, an error shown as an unlinked `role="alert"` in the field is found, an option without a value is picked by `{ value }` matching its label, and a list that stays open after a choice is closed with Escape.
  A multiselect fills a group of checkboxes. A combobox that searches as you type gets the option's label typed, and an option that shows more after its label is picked when it is the only one that starts with it. A label that names a control and the element around it fills the control. `optionLabel` may return a pattern. Form suites fill nested properties and run forms bound to an action on a record each case makes. Table suites add a case per range filter, find a row by its row column's whole text, reload a page with no search box to find a new record, keep both rows ticked in bulk delete, wait for a debounced search before reloading, and sort prices and percentages as numbers. The accessibility case waits for the page's animations to finish. See [Running on Playwright](https://spectarum.shamlo.dev/runners/playwright) and, for web pages, [Getting started with forms](https://spectarum.shamlo.dev/web/getting-started).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.1.0
  - @spectarum/data@0.1.0
  - @spectarum/ui@0.1.0
