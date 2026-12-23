<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
  <img src="docs/assets/logo.svg" alt="Spectarum logo" width="96">
</picture>

# Spectarum

**Describe the resource, get the suite.**
Declarative API, web and mobile testing for Playwright and Vitest (Android apps through Appium; Cypress on the roadmap).

[![npm](https://img.shields.io/npm/v/@spectarum/core?label=%40spectarum%2Fcore)](https://www.npmjs.com/package/@spectarum/core)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Documentation](https://spectarum.shamlo.dev)** · [Getting started](https://spectarum.shamlo.dev/getting-started) · [Examples](examples) · [Skill for coding agents](skills/spectarum/SKILL.md)

> **Early release (0.x).** APIs may still change before 1.0. Changes are listed in each package's
> changelog.

## Install

```bash
# API tests on Playwright
pnpm add -D @spectarum/core @spectarum/playwright @playwright/test

# or on Vitest
pnpm add -D @spectarum/core @spectarum/vitest vitest
```

Add `@spectarum/data` to generate test data from your schemas, and `@spectarum/ui` to test web
forms, tables and detail pages. [Getting started](https://spectarum.shamlo.dev/getting-started)
goes from install to a green generated suite in five minutes.

## The idea

Describe an API resource once (its operations, what each accepts and who may call it) and Spectarum
generates and runs CRUD, schema, negative, permission, filter and lifecycle tests on the runner you
already use. It creates the data each test needs, cleans up everything it created, even when tests
run fully parallel, and explains failures in a form a human can act on.

```ts
export const products = defineResource({
  platform: "admin",
  path: "/products",
  dependsOn: { categoryId: categories },
  // The data table: searchable, filterable, sortable, paged. Each feature gets its tests.
  table: {
    search: ["name", "sku"],
    filters: { status: "choices", categoryId: "id" },
    ordering: ["price", "name"],
    pagination: true,
  },
  retrieve: { permission: "products.view" },
  // Invalid cases come from the schema: one per rule, plus "rejects duplicate sku".
  create: { body: ProductCreate, permission: "products.add" },
  update: { permission: "products.change" },
  delete: { permission: "products.delete" },
});

export default crudSuite(products, { permissions: true, unauthenticated: true });
```

A **data table** is the main page of rows you search, filter, sort and page (`table`). A **list** is
the lighter one a dropdown loads (`list`): fewer fields, and usually no search or pages, though when
it has them it states them the same way and they are tested too.

## Status

| Phase                          | Scope                                                                    | State   |
| ------------------------------ | ------------------------------------------------------------------------ | ------- |
| 0 · Foundation                 | Monorepo, tooling, CI, Spectarum Store demo API                          | ✅ done |
| 1 · Core                       | Config & secrets, platforms, auth strategies, transport, typed resources | ✅ done |
| 2 · CRUD + Playwright + Vitest | `crudSuite`, runner adapters, v1 feature parity                          | ✅ done |
| 3 · Data                       | Schema-driven data generation, auto-negative cases                       | ✅ done |
| 4 · Web UI                     | Declarative forms, tables and detail pages, UI-library agnostic          | ✅ done |
| 5 · Mobile                     | Appium executor for the same form specs: Android (iOS not yet tested)    | ✅ done |
| 6 · Cypress                    | Runner adapter                                                           | → `0.3` |

### Available today

- **[Getting started](docs/getting-started.mdx)**: from install to a green generated suite in five minutes.
- **[Cheat sheet](docs/cheat-sheet.mdx)**: every term (resource, `dependsOn`, `existing()`, personas…) and which to use.
- **[QA walkthrough](docs/qa-walkthrough.mdx)**: a whole module (products, orders, permissions, forms), from config to CI.
- **[`@spectarum/core`](packages/core/README.md)**: config, auth, typed resources, records created and
  cleaned up per test (also under `fullyParallel`), `crudSuite` with invalid, list, action and permission
  cases, invalid cases derived from schemas, multipart uploads, bug-report-style failures.
- **[`@spectarum/data`](packages/data/README.md)**: valid, seeded payloads generated from your schemas,
  so resources need no hand-written `sample`; `faker`, `unique`, `static` and `file` hints.
- **[`@spectarum/playwright`](packages/playwright/README.md)** and **[`@spectarum/vitest`](packages/vitest/README.md)**:
  the same suite files on either runner, plus fixtures for hand-written tests.
- **[`@spectarum/appium`](packages/appium/README.md)**: the same form specs against Android apps
  through Appium (native, React Native and Flutter), registered on Vitest. iOS is not tested yet.
  Demos: [React Native](examples/demo-mobile-rn) and [Flutter](examples/demo-mobile-flutter).
- **[`spectarum`](packages/cli/README.md)**: the command line. `spectarum init` starts a project,
  `spectarum import` writes its resources from an OpenAPI document,
  `spectarum coverage` says which of its requests are untested, `spectarum compare` where the API's
  answers differ from it, `spectarum list` shows every test your suites hold without running them,
  `spectarum doctor` checks a project's setup, and `spectarum sweep` removes
  what stopped runs left behind.
- **[Example QA project](examples/demo-qa)**: one product, tested by one project: a store's
  [backend](examples/demo-api/README.md) (its admin, customer and partner APIs), its
  [dashboard](examples/demo-web-react) and its [customers' mobile app](examples/demo-shop-app), on both
  runners, with generated data and no samples.

## Development

```bash
corepack enable
pnpm install
pnpm build && pnpm test && pnpm test:e2e
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Requires Node.js ≥ 22.12 for development; the packages
support Node.js ≥ 20.19.

## License

[MIT](LICENSE)
