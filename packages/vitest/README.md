# @spectarum/vitest

Runs [Spectarum](https://github.com/shammlo/spectarum) suites on Vitest, and gives hand-written
tests the same fixtures. The suite files are the same ones `@spectarum/playwright` runs.

> Early release (0.x). APIs may still change before 1.0.

```bash
pnpm add -D @spectarum/core @spectarum/vitest vitest
```

## 1. Tell Spectarum your config and resources

```ts
// spectarum.setup.ts: runs before every test file
import { configure } from "@spectarum/vitest";
import * as resources from "./resources/index.js";
import config from "./spectarum.config.js";

configure({ config, resources });
```

```ts
// vitest.config.ts
import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...spectarum("./spectarum.setup.ts", { tags: ["smoke"] }),
    include: ["unit/**/*.test.ts"],
  },
});
```

`spectarum()` adds the setup file, fixes the run id once so every worker shares it, and declares
your suites' tags so `vitest --tags-filter smoke` can select them.

`configure()` options: `validate` (check response bodies against schemas, default `true`),
`strictCleanup` (fail a test whose cleanup left records behind; by default they are annotated),
`latency` (print p50, p95 and the slowest response time per operation when the run ends) and
`transport` (for example `fetchTransport({ fetch: app.fetch })` to test an app in process, without a
server).

To type the `api` fixture, register your resources next to your config, as for Playwright:

```ts
declare module "@spectarum/core" {
  interface Register {
    config: typeof config;
    resources: typeof resources;
  }
}
```

## 2. Register your suites

```ts
// unit/api.test.ts
import { register } from "@spectarum/vitest";
import * as suites from "../suites/index.js";

register(suites);
```

Each suite becomes a `describe` and each case a `test`; `skip` and `only` work as in Vitest, and
tags become Vitest tags. Run one resource with `vitest -t Products`. Cases that need a browser
(`needs: ["page"]`, such as form suites) are skipped here: register them with
[`@spectarum/playwright`](https://github.com/shammlo/spectarum/blob/main/packages/playwright/README.md).

## 3. Write your own tests with the same fixtures

```ts
import { expect, test } from "@spectarum/vitest";
import { products } from "../resources/index.js";

test("paying reserves stock", async ({ api, create }) => {
  const product = await create(products, { stock: 5 });
  await api.products.publish({ id: product.id }, { expect: 200 });
  const order = await api.orders.create({ items: [{ productId: product.id, quantity: 2 }] });
  await api.orders.pay({ id: order.body.id }, { expect: 200 });
  expect((await api.products.retrieve(product.id)).body.stock).toBe(3);
});
```

| Fixture    | Scope | What it is                                                                                |
| ---------- | ----- | ----------------------------------------------------------------------------------------- |
| `api`      | test  | Typed clients, one per resource. What they create is deleted after the test.              |
| `create`   | test  | Creates a record and its dependencies, all deleted after the test.                        |
| `build`    | test  | The payload `create` would send, dependencies created.                                    |
| `existing` | test  | A random existing record (seeded, never one a test created).                              |
| `as`       | test  | Acts as another user: `as(["products.view"])`, `as("viewer")`, `as({ email, password })`. |
| `call`     | test  | Calls an action: `call(publish, { id }, { expect: 200 })`.                                |
| `scope`    | test  | Everything else: `scope.client(…)`, `scope.cleanup(…)`, `scope.allPermissions()`.         |
| `session`  | file  | Shared records and provisioned users for one test file.                                   |

The session is per file, not per worker: Vitest waits for a file's teardown before the run ends,
so shared records and provisioned users are always deleted while the API is still up.

## In reports

- A failed test that generated data or picked existing records gets a `spectarum: replay`
  annotation naming them and the seed to replay them with (`SPECTARUM_SEED`).
- Records a test could not delete are listed in a `spectarum: cleanup` annotation.
