---
name: spectarum
description: Write and run declarative API, web and Android app tests with Spectarum (@spectarum/core, @spectarum/ui, @spectarum/playwright, @spectarum/vitest, @spectarum/appium). Use when a project depends on a @spectarum package, or when asked to add CRUD, invalid-input, permission, list or web form and table tests for an API or a web app on Playwright or Vitest, or form and list tests for an Android app on Appium.
---

# Spectarum

Spectarum generates tests from descriptions. You describe an API resource (its endpoints, what each
accepts and who may call it) or a web form or table, and Spectarum generates and runs the tests on
the runner the project already uses: Playwright or Vitest. Android apps run through Appium, on
Vitest. Cypress is planned.

The rule that matters most: **truth lives in the resource (or the form spec)**. Don't hand-write a
test that Spectarum generates; describe the thing more precisely instead, and the test follows.

Docs: https://spectarum.shamlo.dev. Every page as plain text for you to read:
https://spectarum.shamlo.dev/llms.txt (index) and https://spectarum.shamlo.dev/llms-full.txt (all).
The cheat sheet, https://spectarum.shamlo.dev/cheat-sheet, lists every key on one page.

## Before writing anything

1. Read the project's `spectarum.config.ts`, its resources (usually `resources/`) and suites
   (`suites/`), and the runner config. Follow what is there: names, folders, import style.
2. Check the installed versions in `package.json`. Until 1.0, minor versions can change APIs: read
   https://spectarum.shamlo.dev/changelog when an option you expect is missing.
3. Look at the API itself (its OpenAPI file, routes or handlers) before describing it. Describe what
   it does, not what you guess.

## API tests: config, resource, suite, register

```ts
// spectarum.config.ts: one entry per API (a "platform")
import { auth, defineConfig, env } from "@spectarum/core";

export default defineConfig({
  platforms: {
    api: {
      baseUrl: env.url("API_URL"),
      prefix: "/api/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: { email: env("API_EMAIL"), password: env.secret("API_PASSWORD") },
      }),
      response: { unwrap: "data" }, // when records arrive as { data: … }
    },
  },
});
```

```ts
// resources/categories.ts: one key per operation the API has; a key left out does not exist
import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

export const categories = defineResource({
  platform: "api",
  path: "/categories",
  retrieve: { response: zod.object({ id: zod.number(), name: zod.string() }) },
  create: { body: zod.object({ name: zod.string({ unique: "category" }).min(1).max(100) }) },
  update: true,
  delete: true,
});
```

```ts
// suites/categories.suite.ts: which operations to test; every operation by default
import { crudSuite } from "@spectarum/core";
import { categories } from "../resources/index.ts";

export default crudSuite(categories);
```

Register the suites once: `register(suites)` from `@spectarum/playwright` (with
`defineConfig(spectarum({ config, resources }), { … })` in `playwright.config.ts`) or from
`@spectarum/vitest`. Resources and suites are exported from `resources/index.ts` and
`suites/index.ts`.

What the suite generates from that resource: a happy path per operation (each record read back),
one invalid case per rule in the body schema (missing, too long, wrong format, duplicate from
`unique`), and "answers 404 for a missing record". `boundaries: true` (also on `formSuite`)
adds the accepting side: a value exactly at each limit. Add `permissions` and `unauthenticated` to the
suite for access tests, and `ownership: true` when a record belongs to the user who made it (another
user with the same permissions must be refused it). `protectedFields: true` checks a request cannot set
what its body's schema leaves out, such as `role` or `createdAt`. When the API uses `ETag`/`If-Match`
or a version field, say so with `versioned` on the resource: old versions are then tested too.

Two checks need a fact stated: the most rows a page holds (`pagination: { maxSize: 100, size:
"meta.page_size" }`), and how often a request may be sent (`rateLimitCase({ platform, path:
"/auth/login", limit: 5, auth: false, body })`, in a `suite`).

Turn a check on for every suite in the config, not suite by suite:
`suites: { api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's own
setting wins (`permissions: false`). A suite whose resource states no `permission` then stops the run
with an error: state the permission, or turn it off there when the endpoint needs none.

### Describing well

- **Test data comes from the schemas.** Don't write payloads by hand. Use hints:
  `zod.string({ unique: "label" })` for unique fields (needed for parallel runs),
  `{ faker: "commerce.productName" }` for realistic values, `{ static: "EUR" }` for fixed ones.
  A field no schema can describe goes in the resource's `sample: () => ({ … })`.
- **What a test needs comes from `dependsOn`**: `dependsOn: { categoryId: categories }` creates a
  category first and cleans it up after. `roles.existing({ where: { name: "Viewer" } })` picks a
  record the API already has. Never hard-code ids.
- **Lists and tables**: state `table: { search, filters, ordering, pagination }`, or point at the
  API's own description with `meta: "/meta"`. Each one stated is tested.
- **Anything that isn't create, read, update or delete** (publish, pay, change password) is a
  `defineAction(resource, "name", { endpoint: "POST /:id/publish", … })`.
- **A case only you know** goes in the suite's `cases`, not in a separate file.

## Web tests: forms and tables (Playwright)

```ts
import { email, formSpec, password, select, text } from "@spectarum/ui";

export const signupForm = formSpec({
  url: "/signup",
  fields: {
    name: text().required().notBlank("Enter your name."),
    email: email().required(),
    password: password().required().minLength(8),
    confirm: password({ label: "Confirm password" }).matches("password"),
    plan: select().options(["Free", "Team"]),
    company: text().required().when({ field: "plan", is: "Team" }),
  },
  submit: { name: "Create account" },
  success: { text: "Welcome aboard" },
});
```

Then `register([formSuite(signupForm)])` with `formSuite` from `@spectarum/playwright/forms`.
Each constraint becomes a case ("rejects missing email", "rejects password of 7 characters").
Fields are found by their label: give `label` (or `locate`) only when the label differs from the
key. A form bound to an API resource (`resource: products`) takes its rules from the resource's
schema. `tableSpec` and `tableSuite` do the same for data tables; `detailSpec` for detail pages.
Options worth knowing: `open` (a form behind a button), `frame` (a form in an iframe), `a11y`,
`serverError`, `keyboard`, `unsafeText` on the suite.

## Android apps (Appium, on Vitest)

The same `formSpec`, `tableSpec` and `detailSpec` run on an app with `formSuite`, `tableSuite` and
`detailSuite` from `@spectarum/appium`, each given `{ app: appium({ apk: "./my-app.apk" }) }`,
with `spectarum({ mobile: true })` in `vitest.config.ts`. No setup file is needed until a spec has a
`resource`. Steps by hand are `tap`, `textOf`, `openLink` and `openForm`. Give the app's views
identifiers: the field's key, `<field>-error`, `submit`, `success`, and `row-<id>` for a list's rows.
A `link` opens an edit form, a list or a detail screen. iOS is not tested. Read
https://spectarum.shamlo.dev/mobile/forms before writing one, https://spectarum.shamlo.dev/mobile/options
for every option, and
https://spectarum.shamlo.dev/mobile/troubleshooting when one fails.

## Running and failures

- Run only what you changed: `npx playwright test <folder or file>` or `npx vitest run <file>`.
- When the API has an OpenAPI 3 document, `npx spectarum import <file or address>` writes resources and
  suites from it: start there, then add what a document can't say (unique fields, permissions, `tests`
  for actions). It skips resources the project has; `--update` brings
  the document's changes into the files it wrote and keeps yours. `npx spectarum coverage <file or address>`
  lists the requests no suite tests yet, and `npx spectarum compare <file or address>` where the
  running API's answers differ from the document (it only sends `GET` requests).
- With the `spectarum` package installed, `npx spectarum list <files>` shows the tests a suite makes
  without sending anything, and `npx spectarum doctor` says why every test fails at once: a missing
  variable, an API that is down, a refused sign-in. `npx spectarum sweep` lists what stopped runs
  left; add `--delete` only when the user asks.
  Full suites belong in CI.
- A failure says what was expected, what the API or page did, and how to send the same request
  yourself (credentials masked). It names a seed: `SPECTARUM_SEED=<n>` replays the same data.
- When a generated case fails, the API or page is usually wrong, or the description is. Fix the
  description only if it was wrong about the API; don't weaken it to make a test pass. Park a known
  bug on purpose, with a reason: `skip: "BUG-231"` on the case or operation (API suites), or
  `skip: { "<case id>": "the reason" }` on a `formSuite`. Never silently.
- Spectarum cleans up every record a test created. A run that leaves records behind reports them.

## Don't

- Don't hand-write tests for cases Spectarum generates.
- Don't put credentials in files: use `env()` and `env.secret()`.
- Don't point tests at production: the config's `allowedHosts` exists to prevent it.
- Don't invent options. If you can't find one in the cheat sheet or the options page
  (https://spectarum.shamlo.dev/reference/options), it doesn't exist.
