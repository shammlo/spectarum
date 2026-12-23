# @spectarum/playwright

Runs [Spectarum](https://github.com/shammlo/spectarum) suites on Playwright Test, and gives
hand-written tests the same fixtures.

> Early release (0.x). APIs may still change before 1.0.

```bash
pnpm add -D @spectarum/core @spectarum/playwright @playwright/test
```

API tests need no browser: skip `npx playwright install`.

## 1. Add Spectarum to the Playwright config

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";
import { spectarum } from "@spectarum/playwright";
import * as resources from "./resources/index.js";
import config from "./spectarum.config.js";

export default defineConfig(spectarum({ config, resources }), {
  testDir: "./tests",
  fullyParallel: true,
});
```

`spectarum()` also fixes the run id once, so every worker shares it. Options: `validate` (check
response bodies against schemas, default `true`), `strictCleanup` (fail a test whose cleanup left
records behind; by default they are noted on the test), `latency` and `requestLog` (both below).

To type the `api` fixture, register your resources next to your config:

```ts
// spectarum.config.ts
import type * as resources from "./resources/index.js";

declare module "@spectarum/core" {
  interface Register {
    config: typeof config;
    resources: typeof resources;
  }
}
```

## 2. Register your suites

```ts
// tests/api.spec.ts
import { register } from "@spectarum/playwright";
import * as suites from "../suites/index.js";

register(suites);
```

Each suite becomes a `test.describe`, each case a `test`, each step a `test.step`:

```
Products › create › creates a record
Products › create › rejects missing name
Products › permissions › create denied without products.add
```

- **Tags** become Playwright tags: `tags: ["smoke"]` runs with `npx playwright test --grep @smoke`.
- **`skip` and `only`** work as in Playwright; a `skip` reason shows on the test.
- **Run one resource** with `-g "Products"`.

## 3. Write your own tests with the same fixtures

```ts
// tests/orders-flow.spec.ts
import { expect, test } from "@spectarum/playwright";
import { products } from "../resources/index.js";

test("paying reserves stock", async ({ api, create }) => {
  const product = await create(products, { stock: 5 }); // its category is created too
  await api.products.publish({ id: product.id }, { expect: 200 });
  const order = await api.orders.create({ items: [{ productId: product.id, quantity: 2 }] });
  await api.orders.pay({ id: order.body.id }, { expect: 200 });
  expect((await api.products.retrieve(product.id)).body.stock).toBe(3);
});
```

| Fixture    | Scope  | What it is                                                                                |
| ---------- | ------ | ----------------------------------------------------------------------------------------- |
| `api`      | test   | Typed clients, one per resource. What they create is deleted after the test.              |
| `create`   | test   | Creates a record and its dependencies, all deleted after the test.                        |
| `build`    | test   | The payload `create` would send, dependencies created.                                    |
| `existing` | test   | A random existing record (seeded, never one a test created).                              |
| `as`       | test   | Acts as another user: `as(["products.view"])`, `as("viewer")`, `as({ email, password })`. |
| `call`     | test   | Calls an action: `call(publish, { id }, { expect: 200 })`.                                |
| `scope`    | test   | Everything else: `scope.client(…)`, `scope.cleanup(…)`, `scope.allPermissions()`.         |
| `session`  | worker | The worker's session: shared records and provisioned users.                               |

## What you get in reports

- **Requests, masked.** A failed test gets a `spectarum: requests` attachment: every request it
  sent, cleanup included, with its answer, and tokens, API keys and passwords masked (by value,
  and by field name: `authorization`, `new_password`, `access_token`…). With `trace: "on"`,
  every test gets one. `requestLog: { maxBody: 10_000 }` shows more of each body (2000
  characters by default), and `requestLog: { har: true }` adds the same requests as a
  `spectarum: requests.har` file for a HAR viewer, masked the same way and without cookies.
- **Response times.** With `latency: true`, the run ends with p50, p95 and the slowest response
  time per operation, across every worker:

  ```text
  Spectarum latency per operation (412 requests):
  operation          count  p50 ms  p95 ms  max ms
  products.create       42      88     240     310
  products.table        40      61     190     205
  ```

  Workers save only operation names and times, in the run's private folder.
- **Traces.** Spectarum's own requests are kept out of Playwright traces, because a trace records
  each request whole, credentials included, and traces end up in CI artifacts. They are sent with
  Node's `fetch` instead, so its TLS and proxy settings apply (`NODE_EXTRA_CA_CERTS` for a private
  certificate authority). To see them in the trace viewer while debugging on your own machine, set
  `spectarum({ config, resources, traceRequests: true })`; do not upload those traces. A trace
  still records what your pages send: a page signed in with `signIn` sends its session with
  every request, as in any Playwright trace of a signed-in app.
- **Replay.** When a test that generated data or picked existing records fails, a
  `spectarum: replay` annotation names them and the seed to replay them with (`SPECTARUM_SEED`).
- **Cleanup.** Records a test could not delete are listed in a `spectarum: cleanup` annotation.
- **Ids.** Generated tests carry their stable id (`products/create/rejects-missing-name`) in a
  `spectarum: id` annotation.

## Forms

`@spectarum/playwright/forms` fills and checks forms described with
[`@spectarum/ui`](https://github.com/shammlo/spectarum/blob/main/packages/ui/README.md): no locators in the test.

```sh
pnpm add -D @spectarum/ui @spectarum/data
```

```ts
import { test } from "@playwright/test";
import { openForm } from "@spectarum/playwright/forms";
import { signupForm } from "../forms/signup.form.ts";

test("signs up on the Team plan", async ({ page }) => {
  const form = await openForm(page, signupForm, { seed: 1 });
  await form.fill({ plan: "Team", email: "alex@example.test" }); // the rest is generated
  await form.submit();
  await form.expectAccepted();
});

test("rejects a short password", async ({ page }) => {
  const form = await openForm(page, signupForm);
  await form.fill({ password: "short" });
  await form.submit();
  await form.expectError("password"); // read from the password field only
});
```

| Method                                      | What it does                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `openForm(page, spec, options?)`            | Goes to the spec's `url` and returns the driver. Options below                                         |
| `fill(set?)`                                | Fills every field in order: generated values, or the ones `set` gives. Skips fields whose `when` fails |
| `submit()`                                  | Clicks the submit control, or presses the spec's key                                                   |
| `expectAccepted()`                          | Waits for the spec's signs of success, with `logic: "and"` or `"or"`                                   |
| `expectError(field, message?, timeout?)`    | Waits for the error the spec expects on that field (below); a failure lists what each rule found       |
| `expectRejected(field, message?, timeout?)` | As `expectError`, and fails if the form accepts the value instead (a `FormAcceptedError`)              |
| `errorOf(field)`                            | Reads a field's error now, without waiting                                                             |
| `field(key)`                                | The field's control, as a Playwright `Locator`                                                         |
| `acceptedResponse`                          | The response `success.response` waited for: read the created record from it                            |
| `responses`                                 | Every response to the request `success.response` describes, in order                                   |

| Option     | What it does                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `seed`     | The same seed fills the same values (`"spectarum"`)                                            |
| `unique`   | Makes run-unique values: pass `run.unique` in a test                                           |
| `faker`    | For `faker` fields: the installed `@faker-js/faker` by default; `false`: none                  |
| `timeout`  | Milliseconds to wait for each field (5000)                                                     |
| `params`   | Values for the `:name` parts of the url: `{ id: 42 }` opens `/products/:id/edit` for record 42 |
| `response` | The request the form sends, when the spec's `success` names none; the success when it has none |
| `values`   | Values `fill()` uses instead of generating them; `fill(set)` still wins                        |

`expectError` without a message expects what the spec says for the value filled: the message of
the constraint it breaks (`minLength(8, "At least 8 characters")`), else the field's `message`.
A message is the page's own text and must show. An error the browser shows itself is matched by
its validity state (`tooShort` for `minLength`, `valueMissing` for `required`), never by its text,
which is in the browser's language; so do not write the browser's messages in a spec.

When a form is not accepted, the failure lists every sign of success, each marked as shown or
not, and the errors the fields show.

The driver reads what each control is from the page: native inputs, selects (with option groups),
radio groups, checkboxes and switches (native or `role="switch"`), ARIA comboboxes and listboxes
(options that load late included), trees and menus by `path`, date, time and color inputs, file
inputs, and upload buttons that open the file chooser. A builder that does not fit the element is
an error naming both. Custom `fill` functions, hooks and locator functions receive Playwright
locators. A custom `fill` also gets `{ key, values, page, api }`: `values` holds every field's
value in this fill (a case's wrong one included), so one widget can set several fields, such as a
map pin that is the `latitude` field's fill and reads `values.longitude`.

### A suite per form

`formSuite(spec)` turns a spec into one test per case: the valid submission, one invalid case per
constraint written on its fields, and the cases you add. Each case runs on its own page.
A number field whose input drops keystrokes it won't take (a minus, letters) passes its
"rejects … of -1" case when the input holds another number than the one typed: the field enforces
the rule as it is typed, and the case's last step says what it holds.

```ts
// tests/forms.spec.ts
import { register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";
import { productForm } from "../forms/product.form.ts";
import { signupForm } from "../forms/signup.form.ts";

register([
  formSuite(signupForm),
  formSuite(productForm, {
    beforeOpen: signIn, // (page, context) => …: runs before the form opens
    afterAccepted: deleteCreated, // (form, context) => …: read form.acceptedResponse, delete it
    cases: [
      {
        title: "rejects a taken SKU",
        set: { sku: "TAKEN-1" },
        error: { field: "sku", message: /taken/ },
      },
      { title: "accepts a price of 0", set: { price: 0 } },
      {
        title: "keeps the values after an error",
        async run(form, { page }) {
          await form.fill({ name: null });
          await form.submit();
          await expect(page.getByLabel("SKU")).not.toHaveValue("");
        },
      },
    ],
  }),
]);
```

```
product form › submits a valid form
product form › rejects missing name
product form › rejects name of 151 characters
product form › rejects sku of "!!!"
product form › rejects price of -0.01
product form › rejects a taken SKU
product form › accepts a price of 0
product form › keeps the values after an error
```

A scripted case (`{ title, run }`) gets the opened form and the case's context: `page`, `create`,
`call`, and `api`, typed by the resources your config registers (`api.products.retrieve(id)`). An
option the suite does not know, such as a misspelled one, is an error that names it.

An invalid case passes when the field it is about shows an error, read from that field only. It
fails when the error does not show, and also when the form accepts the value: the request
`success.response` describes succeeds, or a sign of success shows. Either way the failure says
what was filled and what the form's request returned, and a screenshot is attached:

```
FormAcceptedError: product form › price: expected an error after filling -0.01, but the form
accepted it: POST /api/v1/products returned 201 and text /saved/ showed.
Filled:
  - name: "Cobalt saffron pebble"
  - sku: "SP-4X2"
  - price: -0.01
  - category: "Tools"
```

| Option              | What it does                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `cases`             | Cases you write: `{ title, set, error? }` (no `error`: must be accepted), or `{ title, run }`      |
| `fields`, `except`  | Invalid cases only for these fields, or none for these                                             |
| `valid`             | `false` leaves out the valid submission                                                            |
| `generated`         | `false` runs only your own `cases`: no valid submission, no invalid cases                          |
| `skip`              | `{ "<title or id>": "why" }`: a known bug, still listed in the report as skipped                   |
| `tags`              | Tags for every case: `["forms"]` lets `--grep @forms` pick them                                    |
| `signIn`            | Signs the browser in through the API first: see below                                              |
| `beforeOpen`        | Runs on the page before the form opens: sign in, set a cookie, mock a request                      |
| `afterLoad`         | Runs once the page has loaded (and is `ready`), before the form opens: close a tour or banner      |
| `a11y`              | Adds an accessibility case (axe): `true`, or `{ impact, disable, tags, include, exclude }`         |
| `afterAccepted`     | Runs after the form accepted a submission, also one it should have rejected: clean up              |
| `faker`, `timeout`  | As for `openForm`                                                                                  |
| `errorTimeout`      | How long an invalid case waits for its error, in milliseconds (5000)                               |
| `serverError`       | Adds a case where the form's request answers 500: see [More cases](#more-cases)                    |
| `unsavedChanges`    | Adds a case that leaves a filled form and expects to be asked first                                |
| `keyboard`          | Adds a case that fills and submits the form with the keyboard                                      |
| `visual`            | Adds a screenshot comparison of the open form                                                      |
| `browser`, `matrix` | The browser the cases run in, or one suite per browser: see [Browsers](#browsers-clocks-and-mocks) |
| `clock`, `mock`     | A fixed time for the page, and requests answered without the server                                |

### More cases

Each of these adds one case to the form's suite. They are off by default.

```ts
formSuite(staffForm, {
  serverError: true, // or { request: "POST /api/staff", status: 503, text: /try again/i }
  unsavedChanges: true, // or { leave: { role: "link", name: "Back" }, text: "Discard changes?" }
  keyboard: true,
  visual: { mask: ".last-saved", maxDiffPixelRatio: 0.01 },
});
```

```
staff form › shows an error when the server fails
staff form › warns before leaving with unsaved changes
staff form › fills and submits with the keyboard
staff form › looks as it did
```

- **`serverError`** fills the form with valid values, makes its request (the spec's
  `success.response`, or `request`) answer 500, and expects an error to show: `text`, or any
  `role="alert"`, `role="status"` or `aria-live` element with text. It fails when the page says
  nothing, or shows success anyway.
- **`unsavedChanges`** fills the form, then leaves. `true` closes the page and expects the browser's
  "Leave site?" (`beforeunload`). For a guard of the app's own, `leave` is what navigates away and
  `text` what its dialog says (any dialog by default), and the page must not have moved.
- **`keyboard`** reaches each field with Tab, in order, types the text fields, and submits with
  Enter on the submit button. A field that Tab never reaches fails the case and is named: a keyboard
  user cannot get to it.
- **`visual`** compares a screenshot of the open form with the one accepted before
  (`toHaveScreenshot`). Run with `--update-snapshots` to accept a new look; `mask` paints over what
  changes on every run. Screenshots differ between operating systems, and Playwright keeps one
  baseline per platform (`…-linux.png`, `…-darwin.png`): take and commit the baselines where the
  suite runs for real, usually CI, and keep other platforms' out of the repository.

### Browsers, clocks and mocks

Form, table and detail suites take the same options for the browser their cases run in:

```ts
formSuite(staffForm, {
  browser: { timezone: "Asia/Baghdad" }, // also viewport, locale, colorScheme, mobile, userAgent
  matrix: ["mobile", "rtl"], // every case once per browser, each a suite of its own
  clock: { time: "2026-03-01T09:00:00Z" }, // the page's clock starts here
  mock: {
    "GET /api/roles": { body: [] }, // the empty state
    "GET /api/stats": { status: 500 }, // an error state
    "GET /api/reports/*": { body: { rows: [] }, delayMs: 3000 }, // a slow answer
  },
});
```

```
staff form › mobile › submits a valid form
staff form › rtl › submits a valid form
```

- **`browser`** and **`matrix`** are applied by `register()` with `test.use`, so each case gets a
  context with those settings. Presets: `mobile` (390×844, touch), `tablet`, `desktop`, `rtl`
  (locale `ar`) and `dark`. Name your own: `matrix: { "small phone": { viewport: { width: 320,
  height: 568 } } }`.
- **`clock`** installs Playwright's clock before the page loads, so dates, countdowns and "x minutes
  ago" show the same on every run.
- **`mock`** answers matching requests without the server: `"METHOD /path"`, with `*` within a
  path segment, `**` across them, and `*` for any method. An answer takes `status` (200), `body`
  (JSON unless a string), `headers`, `delayMs` and `abort: true` (a network error). Mocks are added
  after `beforeOpen`, so they win over routes it adds. `mockRoutes(page, mocks)` does the same in a
  test of your own.

### Signing in through the login page

The suites above sign in through the API, so no case meets the login page. `signInSuite` tests
the login page itself, with real credentials from the environment:

```ts
import { env } from "@spectarum/core";
import { signInSuite } from "@spectarum/playwright/forms";

register([
  signInSuite(loginForm, {
    credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") },
    wrongPassword: { field: "password", error: /invalid email or password/i },
  }),
]);
```

```
login form › signs in through the login page
login form › refuses a wrong password
```

The first case fills the credentials, submits, and waits for the spec's `success` (a URL, say). With
`wrongPassword`, the second changes that field and expects an error, and no success. Credentials
are read when the case runs; a missing variable fails it and names the variable.

Built for real credentials: a `Secret`, or a field that is a password or named like a credential,
is set without Playwright showing the value in the report's steps, and every failure masks them.
A trace or a video would still keep what the page is given, so the cases refuse to run while the
test records either. Run the suite in a project of its own, or a spec file with
`test.use({ trace: "off", video: "off" })`.

### Forms bound to a resource

A spec with a `resource` (see [`@spectarum/ui`](https://github.com/shammlo/spectarum/blob/main/packages/ui/README.md#forms-bound-to-a-resource)) runs
each case against the API it saves to:

- **Values.** The case builds a payload through the API, as an API test would, and fills the form
  with it: valid by the resource's schema, unique where the schema needs it. A dependency (the
  category a product needs) is created first, and its option is picked by the field's
  `optionLabel`.
- **Cleanup.** Every record the form creates is deleted when the case ends, also when the case
  failed, or the form created it and then showed an error. Records nobody deletes show in the
  run's leftover check.
- **Edit forms.** A spec whose `url` has a parameter (`/app/products/:id/edit`) edits a record:
  each case creates one through the API, opens the form for it, and expects a `PUT` or `PATCH` to
  that record. The record is deleted with the case.
- **Success.** Without a `success` on the spec, the form's request succeeding is the success.

```ts
// tests/forms.spec.ts
import { register } from "@spectarum/playwright";
import { formSuite, type SuiteSignIn } from "@spectarum/playwright/forms";
import { productEditForm, productForm } from "../forms/products.form.ts";

/** Where the app keeps its token: the browser starts signed in, no login page. */
const signIn: SuiteSignIn = { storage: "sessionStorage", key: "token" };

register([
  formSuite(productForm, { signIn }),
  formSuite(productEditForm, {
    signIn,
    // An edit page opens with a category chosen, and its list has no empty option.
    skip: { "rejects missing category": "a product always has a category" },
  }),
]);
```

`signIn` takes the token the platform's auth strategy sends (its `Authorization` header, without
`Bearer`) and puts it where the app reads it, before the app's scripts run:
`{ storage: "sessionStorage" | "localStorage", key }` or `{ cookie, url? }`, with `value(headers)`
when the app stores something else, `platform` when the spec has no resource, and `as` to sign in
as a persona or with permissions. `signIn(page, api.platform("admin"), session)` does the same in
a test of your own. These suites need Spectarum's config, since they use the API.

A token in storage goes only to the app's own pages: the origin of the platform's base URL and of
Playwright's `baseURL`. Another site the page opens or frames never gets it. An app served from
another origin than both names it: `{ storage: "sessionStorage", key: "token", origin: "https://app.example.com" }`.

A failure lists what each field was filled with; a password field, or one named like a credential
(`pin`, `apiKey`), shows `[redacted]`.

Filling `null` into a radio group or combobox that opens with a choice, as on an edit form, is an
error that says so: the page has no way back to nothing chosen, so the case would test nothing.

Values come from the run's seed and the case, so a replay with the same `SPECTARUM_SEED` fills the
same values, and unique fields get the run's unique values. Form suites need no Spectarum config:
without `spectarum()` in the Playwright config they run as long as they do not call the API.

A form in a dialog (`open: { name: "Add staff" }` on the spec) is opened by clicking that button
after the page loads. An edit form opened from a row (`open: { name: "Edit", row: "email" }`) gets a
record made through the API for each case; its row is found by that field's value, through the
page's search box when the record is on another page. When Edit is an item of the row's actions
menu, `menu` names the button that opens it: `open: { row: "email", menu: "Actions", name: "Edit" }`
clicks that button in the row, then the menu item.

## Data tables and detail pages

`tableSuite` and `detailSuite` turn a [table or detail page spec](https://github.com/shammlo/spectarum/blob/main/packages/ui/README.md#data-tables-and-detail-pages)
into tests. Every case creates the records it needs through the API and deletes them afterwards, so
a search or a filter always has something known to find, whatever else the database holds.

```ts
import { register } from "@spectarum/playwright";
import { detailSuite, formSuite, tableSuite } from "@spectarum/playwright/forms";

register([
  tableSuite(staffTable, { signIn }),
  detailSuite(staffDetail, { signIn }),
  formSuite(staffAddForm, { signIn }),
  formSuite(staffEditForm, { signIn }),
]);
```

```
staff table › shows a record in its row
staff table › searches by name
staff table › searches by email
staff table › filters by status
staff table › filters by roleId
staff table › sorts by name
staff table › sorts by createdAt
staff table › moves between pages
staff table › opens a record's detail page
staff table › deletes a record after confirming
staff table › keeps a record when deleting is cancelled
staff table › shows Delete with staff.delete
staff table › hides Delete without staff.delete
staff table › refuses a user without staff.view
staff detail page › shows a record's values
staff detail page › refuses a user without staff.view
```

- **Search and filters** wait for the table to update, then check the record is there and every
  row matches: each row holds the search term; each row's column has the filter's value.
- **Sorting** clicks the column's header (or the button in it) and checks the column is in order,
  then clicks again for the other way.
- **Pages:** the case creates more than a page of its own records, so there is a second page
  whatever other tests do meanwhile; Next shows other rows, Previous
  goes back.
- **Permissions:** each case signs in as a user with exactly the permissions it names (the page's
  own, plus or minus the one checked), so `access` must be in the config. A button inside rows is
  checked on a row the case created.
- **Empty state:** with `empty` on the spec, a case searches for a value no record has and expects
  that text.
- **Columns, export, bulk actions, counts and state**, each when the spec states it:
  `columnToggle` hides the last column through its menu and shows it again; `export` downloads a
  `.csv` whose header names the columns and which holds the case's record; `bulk` selects two
  records' rows and deletes them with one button (and its confirm dialog); `summary` searches for
  one record and expects the count to say 1; `keepsState` searches, reloads, and expects the same
  search and rows.

  ```
  staff table › hides and shows a column
  staff table › exports the rows as CSV
  staff table › deletes selected records in bulk
  staff table › counts the rows it shows
  staff table › keeps its search after a reload
  ```

### Accessibility

`a11y: true` on a form, table or detail suite adds a case, "has no accessibility violations", that
runs [axe](https://github.com/dequelabs/axe-core) on the page: the form as it opens, the table with a
record of the case's own in it, the detail page of one. It fails with each violation's rule, an
element it found and a link to the fix. It needs `@axe-core/playwright` installed
(`pnpm add -D @axe-core/playwright`).

```ts
tableSuite(staffTable, {
  signIn,
  a11y: {
    impact: "serious", // the least that fails (default): serious and critical
    disable: ["color-contrast"], // a known issue
    exclude: [".map"], // a third-party widget
    // tags: ["wcag2a", "wcag2aa"], include: ["main"]
  },
});
```

`tableSuite` and `detailSuite` take `signIn`, `skip`, `tags`, `serial` (cases one at a time), the
[browser options](#browsers-clocks-and-mocks) `browser`, `matrix`, `clock` and `mock`, and two hooks on the test's page: `beforeOpen(page, context)` before the page opens (a cookie, a mocked
request) and `afterLoad(page, context)` once it has loaded and is `ready` (close a tour, accept a
banner).

`expectToast(page, text)` waits for a toast: an element with `role="status"`, `role="alert"` or
`aria-live` that shows the text.
