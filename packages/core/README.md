# @spectarum/core

Runner-agnostic engine behind [Spectarum](https://github.com/shammlo/spectarum).

> Early release (0.x). APIs may still change before 1.0.

## Configuration

Describe each API surface (a _platform_) once. Values are literals or `env()` references;
nothing is read from the environment until the config is resolved.

```ts
// spectarum.config.ts
import { defineConfig, env } from "@spectarum/core";

const config = defineConfig({
  platforms: {
    admin: {
      baseUrl: env.url("ADMIN_API_URL"),
      prefix: "/api/v1",
    },
    partner: {
      baseUrl: env.url("PARTNER_API_URL"),
      headers: { "X-Api-Key": env.secret("PARTNER_API_KEY") },
      timeoutMs: env.number("PARTNER_TIMEOUT_MS", { default: 10_000 }),
    },
  },
});

export default config;

// Make platform names known project-wide: `platform: "admin"` autocompletes,
// `platform: "admn"` fails to compile.
declare module "@spectarum/core" {
  interface Register {
    config: typeof config;
    // Optional: permission names, checked in `permission: …` and `as([...])`.
    permissions: "products.view" | "products.add" | "products.change" | "products.delete";
  }
}
```

| Reference                           | Resolves to                                         |
| ----------------------------------- | --------------------------------------------------- |
| `env("NAME", { default? })`         | `string`                                            |
| `env.optional("NAME")`              | `string \| undefined`                               |
| `env.number("NAME", { default? })`  | `number`                                            |
| `env.boolean("NAME", { default? })` | `boolean` (`true/false`, `1/0`, `yes/no`, `on/off`) |
| `env.url("NAME", { default? })`     | absolute http(s) URL, no trailing slash             |
| `env.secret("NAME")`                | `Secret` (never printed, see below)                 |

### Resolving

```ts
import { resolveConfig } from "@spectarum/core";
import { loadEnv } from "@spectarum/core/node";

loadEnv(); // .env → .env.local → .env.$SPECTARUM_ENV → .env.$SPECTARUM_ENV.local
const resolved = resolveConfig(config);
```

Every problem is reported at once, with its path:

```
ConfigError: Invalid Spectarum config (2 problems):
  - platforms.admin.baseUrl: environment variable ADMIN_API_URL is not set
  - platforms.partner.timeoutMs: environment variable PARTNER_TIMEOUT_MS must be a number: not a number (got "ten")
```

Real environment variables (CI secrets, shell exports) always win over `.env` files.
Keep `*.local` files out of git.

## Secrets

Beyond what Spectarum masks on its own (passwords, tokens, keys, signatures…), `redact` masks your
domain's sensitive data in errors, reports and logs. `keys` are field and header names whose values
are always masked: a string is a word of the name (`"iban"` covers `customerIban`), a pattern is
tested against the whole name. `patterns` are masked wherever they appear:

```ts
defineConfig({
  redact: { keys: ["iban", /^x-tenant/], patterns: [/\b\d{3}-\d{2}-\d{4}\b/] },
  platforms: { … },
});
```

`env.secret()` values are `Secret` instances. They print as `[redacted]` everywhere:
`String()`, template literals, `JSON.stringify`, `console.log`. Only `secret.reveal()` returns the value.

`resolveConfig` also returns a `redactor` pre-loaded with every secret in the config. Spectarum uses it
to mask those values (and their URL-encoded and base64 forms) in logs, reports, cURL reproductions and
errors, and always masks the values of sensitive keys: any header or field whose name has a word such
as `authorization`, `cookie`, `password`, `secret`, `token`, `otp` or `api key` in it, so
`new_password`, `currentPassword` and `x-auth-token` are masked too (`isSensitiveKey(name)` says
which). Values under 4 characters are masked by key only, never wherever they appear: masking `1`
or `ok` in every log line would make reports unreadable.

```ts
resolved.redactor.redact("curl -H 'X-Api-Key: pk_live_123456'");
// → "curl -H 'X-Api-Key: [redacted]'"
```

## HTTP client

`HttpClient` sends requests to one platform. It builds URLs from `baseUrl + prefix + path`, adds
platform headers and auth, parses responses, and masks every secret in the errors it throws.

```ts
import { auth, env, HttpClient, resolveConfig } from "@spectarum/core";

const config = resolveConfig(spectarumConfig);
const admin = new HttpClient({
  platform: config.platforms.admin,
  redactor: config.redactor,
  auth: auth.login({
    path: "/auth/login",
    credentials: { email: "qa@example.com", password: adminPassword }, // a Secret
  }),
  response: { unwrap: "data", keys: "camel" }, // { data: { image_url } } → { imageUrl }
  requestKeys: "snake", // send { imageUrl } as { image_url }
});

const product = await admin.post("/products", { name: "Desk lamp" }, { expect: 201 });
product.body; // shaped: unwrapped and camelCased
product.raw; // exactly what the server sent, e.g. to read `meta`
```

- **Auth strategies**: `auth.login()` logs in on first use, caches the token per worker, and logs
  in again, once for all in-flight requests, when the API answers 401. It finds the token in
  common shapes (`access_token`, `token`, `data.token`…) or where you point `token`.
  `auth.bearer(token)` and `auth.apiKey(header, key)` send fixed credentials, and
  `auth.basic(username, password)` sends HTTP Basic auth, the password and the encoded pair
  masked. `auth.apiKey({ query: "api_key" }, key)` puts the key in every URL instead of a header,
  masked in logs and reports. Implement `AuthStrategy` for anything else.
- **OAuth 2.0 client credentials**: `auth.oauth2ClientCredentials(…)` with `tokenUrl`,
  `clientId`, `clientSecret` and `scope` posts `grant_type=client_credentials` to the token
  endpoint (an identity provider's absolute URL, checked against `allowedHosts`, or a path on the
  platform), sends the access token as a bearer token, and fetches a new one 30 s before
  `expires_in` runs out (`refreshBeforeMs`) or after a 401. `clientAuth: "basic"` sends the client
  as Basic auth instead of form fields; `params` adds fields such as `audience`.

  ```ts
  auth.oauth2ClientCredentials({
    tokenUrl: env.url("TOKEN_URL"),
    clientId: env("CLIENT_ID"),
    clientSecret: env.secret("CLIENT_SECRET"),
    scope: ["orders.read", "orders.write"],
  });
  ```

- **Cookie sessions**: `auth.cookieSession({ path, credentials })` posts the credentials (as a
  form with `form: true`), keeps the cookies the login sets (a redirect's too), and sends them as
  `Cookie` on every request; a 401 signs in again. `csrf` sends a CSRF token back in its header,
  read from a cookie or the login's body; `from` GETs a page first for APIs that set the CSRF
  cookie before they accept a login. Cookie values and the token are masked.

  ```ts
  auth.cookieSession({
    path: "/auth/login/",
    credentials: { username: env("ADMIN_USER"), password: env.secret("ADMIN_PASSWORD") },
    csrf: { from: "/auth/csrf/", cookie: "csrftoken", header: "X-CSRFToken" },
  });
  ```

- **Renewing before expiry**: `refreshBeforeMs` on `auth.login` and `auth.otp` signs in again that
  long before the token expires, instead of waiting for a 401 (for APIs that answer an expired
  token with 403). The expiry comes from the response's `expires_in` (`expiresIn` points
  elsewhere), else from the token's `exp` when it is a JWT.
- **One-time codes**: `auth.otp({ send, code, verify })` asks the API to send a code, gets it, and
  trades it for a token. `code` is a fixed code the API accepts for test accounts
  (`env.secret("OTP_CODE")`), or a function that reads it from what `send` answered or from
  somewhere else (a test inbox, a dev-only endpoint). The code goes in the verify body as
  `verify.codeField` (default `code`). Leave `send` out when no code is requested first. It is
  cached, refreshed and shared (`share: "run"`) like `auth.login`.

  ```ts
  auth.otp({
    send: { path: "/auth/otp/send", body: { phone: env("CUSTOMER_PHONE") } },
    code: env.secret("OTP_CODE"),
    verify: { path: "/auth/otp/verify", body: { phone: env("CUSTOMER_PHONE") } },
    share: "run",
  });
  ```
- **One login per worker, or per run**: `auth.login({ …, share: "run" })` logs in once for the
  whole run instead of once per worker. The first worker to need a token logs in and the others
  reuse it; after a 401, one worker logs in again for all. Use it when logins are rate-limited,
  slow (single sign-on) or send a "new sign-in" email. The token waits in a file only your user can
  read, named by a hash, under the system temp folder, and is deleted when the run ends (the
  Playwright and Vitest packages do it). When you set `SPECTARUM_RUN_ID` yourself, to share one run
  across CI shards (letters, digits, `-`, `_` and `.`, e.g. `${{ github.run_id }}-${{ github.run_attempt }}`),
  the run is yours to end: call `clearSharedTokens()` from `@spectarum/core/node` in a last step. The default, `"worker"`, keeps each token in its worker's memory.
- **Auth headers**: `await admin.authHeaders()` gives the headers its strategy sends (signing in
  first if it has not), e.g. to put the token in a browser.
- **Negative tests**: `{ auth: false }` sends a request without auth; error bodies are never
  unwrapped, so validation errors arrive as the server sent them.
- **Expectations**: `{ expect: 201 }` throws an `HttpStatusError` with the method, URL, status and
  the (redacted) response body.
- **Files**: a body with a `File` or `Blob` anywhere is sent as multipart/form-data, nested fields
  flattened as Django REST Framework reads them (`address.city`, `items.0.name`, a list as a
  repeated key) and re-keyed like JSON: `admin.post("/categories/7/image", { image: file })`.
  `{ multipart: true }` sends a body without files the same way; `{ form }` sends a `FormData`
  you built as is. Reports list the fields, and the cURL command reproduces them with `-F`.
- **Transports**: `fetchTransport()` is the default. Pass `fetch: app.fetch` to test a Hono, Next.js
  or any other fetch-style handler in-process, without starting a server. Runner adapters may plug
  in their own (`@spectarum/playwright` records each test's requests, masked, for its report).
  Network failures and timeouts throw `TransportError`. `response.bytes` is the body as received,
  for downloads.

## Platform options

A platform can declare how it authenticates, how it reports errors and how its bodies are shaped,
so every client and resource on it behaves the same way:

```ts
export default defineConfig({
  platforms: {
    admin: {
      baseUrl: env.url("ADMIN_API_URL"),
      prefix: "/api/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") },
      }),
      errors: errorAdapters.drf,
      response: { unwrap: "data", keys: "camel" },
      requestKeys: "snake",
    },
  },
});
```

`env()` values inside auth strategies are checked by `resolveConfig` with the rest of the config, so
a missing password fails at startup with its path (`platforms.admin.auth.credentials.password`), not
in the middle of a test run.

`multipart: { notation: "brackets" }` names nested multipart fields `address[city]`,
`items[0][name]` and `tags[]`, for Rails, Laravel and PHP; the default is `"dot"`.

`dependencies` sets how plain dependencies are provided on the platform: `"create"` (the default),
`"existing"` or `"existing-or-create"`. See [Existing records](#existing-records).

`retry: { on, times, delayMs }` sends a request again when the API answers one of `on` (default
`[429, 503]`), up to `times` more times (default 3). It waits what `Retry-After` says, else
`delayMs` (default 1000) doubled each time, never more than 30 s. Without `retry`, nothing is
retried.

Only `methods` are resent (default GET, HEAD, OPTIONS, PUT and DELETE, which do no harm sent
twice), so a POST that ran but answered 503 never makes a second record. Two answers mean the API
never ran the request, and any method goes again after them: a 429, and a refused connection (an API
restarting). So a rate-limited sign-in is retried. Other network errors are resent for `methods`
only (`networkErrors: false` turns that off), and a timeout never is. Add `"POST"` to `methods` for
an API whose creates are idempotent.

A computed wait is spread out (`jitter`, on by default: 50 to 100% of it), so workers rate-limited
together don't come back together; a `Retry-After` is waited as the API says. `maxElapsedMs` caps the
time all retries of one request may take, waits included.

`readOnly: true` refuses every request but GET, HEAD and OPTIONS before it is sent, with a
`ReadOnlyError`; sign-ins still go out. Use it for smoke tests against an environment nothing may
change, such as production.

`hooks` run around every request the platform sends, sign-ins, retries and redirects included.
`onRequest(request)` returns headers to add or replace: an HMAC signature, a tenant or correlation id.
A value under a sensitive name (`x-signature`, `x-api-key`) is masked in logs. `onResponse(response,
request)` sees each answer, to log or collect it:

```ts
hooks: {
  onRequest: ({ method, url, body }) => ({ "x-signature": sign(method, url, body) }),
  onResponse: ({ status }, { method, url }) => log.push(`${method} ${url} ${status}`),
},
```

`tls` reaches an API behind a private certificate authority or mutual TLS: `ca` to trust, a client
`cert` and `key` (PEM text: `env.secret("CLIENT_KEY")` or `readFileSync("client.key", "utf8")`), a
`passphrase`, and `rejectUnauthorized: false` to accept any server certificate (never against
production). `proxy` sends every request through an HTTP proxy (`http://user:pass@proxy:3128`),
HTTPS through a `CONNECT` tunnel; its password is masked. Both need a transport that applies them:
the Playwright and Vitest runners use `nodeTransport()` from `@spectarum/core/node`, which does.
Any other transport refuses to send a request without them, as does Playwright's
`traceRequests`.

```ts
admin: {
  baseUrl: env.url("ADMIN_API_URL"),
  tls: { ca: env("INTERNAL_CA"), cert: env("CLIENT_CERT"), key: env.secret("CLIENT_KEY") },
  proxy: env.secret("HTTPS_PROXY"),
},
```

`maxConcurrency: 4` lets at most four requests to the platform be in flight at once in a worker;
the rest wait their turn. For APIs that throttle or fall over under parallel load.

`maxDurationMs` is a time budget for every operation on the platform; an operation's own
`maxDurationMs` (`retrieve: { maxDurationMs: 300 }`) wins. A slower answer fails the call with a
`SlowResponseError` in whichever test makes it. It judges the request alone (`responseMs` on every
response), not the sign-in or retries before it, and never a cleanup.

### Allowed hosts

`allowedHosts` lists the only hosts a run may reach. A string is a host name, a pattern is tested
against it. A platform's `baseUrl` outside the list is a config error, so nothing runs, and the
Playwright runner checks its `baseURL` the same way:

```ts
defineConfig({
  allowedHosts: ["localhost", "127.0.0.1", /\.test$/, /^staging\./],
  platforms: { admin: { baseUrl: env.url("ADMIN_API_URL") } },
});
```

Left out, any host is allowed. Set it in any project that points at a database you care about.

A host with a port (`"localhost:3000"`) allows that port only. Names are compared in lower case and
without a trailing dot, and IPv6 is written in brackets (`"[::1]"`). Every request is checked, not
just the `baseUrl`: one aimed elsewhere throws a `HostNotAllowedError` before it is sent.

Redirects are followed only within the request's own origin (scheme, host and port). A redirect to
anywhere else comes back as the 3xx it is: following it would send the request's credentials and
body (a password, an API key header) to a host nothing checked. `redirect: "none"` on the platform,
or on one request (`api.get("/old", { redirect: "none" })`), follows none, to test the redirects.

## Error responses

Every 4xx/5xx response carries `response.error`, normalized from the backend's format:

```ts
const res = await api.products.create({ name: "x".repeat(151), sku: "LAMP-001", price: -1 });
res.error;
// {
//   status: 422, category: "validation", adapter: "drf",
//   fields: [
//     { path: "name", kind: "too_long", limit: 150, message: "Ensure this field has no more than 150 characters." },
//     { path: "price", kind: "too_small", limit: 0, message: "Ensure this value is greater than or equal to 0." },
//     { path: "sku", kind: "duplicate", message: "product with this sku already exists." },
//   ],
// }
fieldIssues(res.error, "name", "too_long"); // the issues for one field (and kind)
```

Built-in adapters: `errorAdapters.drf` (Django REST Framework field trees), `errorAdapters.problem`
(RFC 9457 problem details with `errors[]` or `invalid-params`), `errorAdapters.classValidator`
(NestJS's `ValidationPipe`: `message` as a list of class-validator sentences; a type, format or choice
error on a field also counts as `required`, since class-validator never says so),
`errorAdapters.generic` (Laravel, Rails,
express-validator, Zod-style arrays and `{ error }` bodies) and `errorAdapters.auto`, the default,
which tries them in turn. Kinds come from the backend's codes when it sends them and from the
frameworks' default messages otherwise, so one negative test (`name` is `required`) works against any
backend. Write an `ErrorAdapter` for anything else.

## Resources and the typed client

A resource has one key per operation its API has: `list`, `table`, `retrieve`, `create`, `update`,
`patch` and `delete`. Each is `true`, or what it accepts, answers and needs. An operation you leave
out does not exist: not on the client, and not in a suite.

`table` is the main data table: its rows and what it can search, filter, sort and page. `list` is
the lighter list other pages call (a dropdown): a few fields, and `existing()` picks from it. Most
lists have no search or pages; one that does states them as a table does (`list: { search,
pagination }`), and they are tested the same way. When both exist and the table has `GET /`, give the list its endpoint:
`list: { endpoint: "GET /all", response: StaffOption }`.

```ts
import { createClient, defineAction, defineResource } from "@spectarum/core";

export const products = defineResource({
  platform: "admin",
  path: "/products",
  table: { permission: "products.view" },
  retrieve: { response: Product }, // any Standard Schema: Zod, Valibot, ArkType…
  create: { body: ProductCreate, permission: ["products.add", "categories.view"] },
  update: { permission: "products.change" }, // sends what create accepts
  delete: { permission: "products.delete" },
});

// products.actions.ts: anything beyond CRUD, with how to test it (see "Actions" below)
export const publish = defineAction(products, "publish", {
  endpoint: "POST /:id/publish",
  response: Product,
  permission: "products.change",
});

const api = createClient(resolveConfig(config), { products, orders });

const created = await api.products.create({ name: "Arc lamp", sku: "ARC-001" }, { expect: 201 });
created.body.id; // typed from `Product`
await api.call(publish, { id: created.body.id }); // `id` is required by the path
await api.products.table({ query: { search: "ARC" } }); // one page of the data table
```

- Methods return the full response (status, body, `error`), so the same client serves positive and
  negative tests. Pass `{ expect: 201 }` to throw on anything else.
- `api.orders.update` is a type error when orders have no `update`.
- Each operation's `response` (defaulting to `retrieve`'s, then `create`'s) checks every successful
  body. `SchemaValidationError` lists every mismatch and, for a missing field, the keys the body has
  and the likely match in another casing (`did you mean "imageUrl"?`). Turn it off with
  `createClient(config, resources, { validate: false })`.
- `update` sends `create`'s body unless it states its own; `patch` sends `update`'s, partially.
- Nested resources take their parent ids through `scope`: `api.orderItems.scope({ orderId }).list()`.
- `api.products.idOf(response)` finds a created record's id in the body, `data.id`, or the
  `x-content-id` / `location` headers.
- Resources on the same platform share one HTTP client, so a login happens once per worker.

### APIs that are not plain REST

| Your API                                                      | How you describe it                                                                |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET/POST /products`, `GET/PUT/PATCH/DELETE /products/:id`    | `path: "/products"` and the operations it has                                      |
| Create at `POST /products/create/`, edit at `POST /:id/edit/` | `create: { endpoint: "POST /create/" }`, `update: { endpoint: "POST /:id/edit/" }` |
| The id is a `uuid` or `slug`                                  | `idField: "uuid"`                                                                  |
| `POST /products/:id/publish`                                  | `defineAction(products, "publish", { endpoint: "POST /:id/publish" })`             |
| Children: `/orders/:orderId/items`                            | `path: "/orders/:orderId/items"`, `dependsOn: { orderId: orders }`                 |
| Lists come as `{ results: [...] }`                            | `list: { items: "results" }`, or once per platform with `response.unwrap`          |
| Records are archived, not deleted                             | ``cleanup: ({ id, http }) => http.post(`/products/${id}/archive`)``                |
| Removing one takes an action first (refund, then delete)      | `cleanup: async ({ id, call, http }) => { await call("refund", { id }); … }`       |
| Records cannot be removed at all, and that is fine            | `cleanup: false` (reported as kept, not left behind)                               |
| Writes accept only multipart/form-data                        | `multipart: true`                                                                  |

`endpoint` paths are relative to `path`; `"/"` is the collection itself. Paths for `retrieve`,
`update`, `patch` and `delete` must contain `:id`. Mistakes fail when the resource is defined, with
the fix; so do the keys of earlier versions (`schemas`, `permissions`, `endpoints`, `actions`), each
saying where it moved. `cleanup` replaces `DELETE` when removing a test's records; return the
response to have its status judged like a delete. It gets `call` to send an action first, such as
refunding a paid order; `call` returns the response whatever its status, so a step that does not
apply (refunding an order never paid) does not stop the cleanup.

## Assertions

`createAssert()` gives runner-neutral assertions whose failures read like bug reports: what was
expected, what happened, the request and response, and a cURL command to reproduce it, with every
secret masked. Every runner shows them natively.

```ts
const assert = createAssert({ redactor: config.redactor, title: "Products › create" });

assert.status(res, 201);
assert.body(res, { name: "Arc lamp", status: "draft" }); // extra fields allowed
assert.fieldError(res, "name", "too_long"); // works with any error adapter
assert.equal(actual, expected); // deep, exact
assert.ok(stock === 3, "stock should drop by 2");

assert.soft.status(res, 200); // collect instead of throwing…
assert.soft.body(res, { total: 42 });
assert.flush(); // …and throw them together
```

```
Products › create › rejects name longer than 150 (too_long)

  Expected 4xx with a "too_long" error on "name", got 201 Created.

  The API accepted an invalid payload.

  POST https://api.example.com/api/v1/products  →  201 Created  (29 ms)
  Request:  {"name":"xxxxxxxxxxxxxxxxxxxxxxxx…(151 chars)","sku":"ARC-001","price":49.9}
  Response: {"data":{"id":1042,…}}

  Reproduce:
  curl -X POST 'https://api.example.com/api/v1/products' \
    -H 'authorization: [redacted]' \
    -H 'content-type: application/json' \
    --data-raw '{"name":"xxxx…","sku":"ARC-001","price":49.9}'
```

Comparisons are exact by default: `"10.50"` is not `10.5`, and `"DRAFT"` is not `"draft"`, as an
API that changes a value's type or case is often the bug. When yours does it on purpose, pass
`{ lenient: true }`, or turn on only the rules you need: `{ lenient: { numbers: true } }` (also
`case`, `dates`, `keys`). For every check, set it once in the config: `assert: { lenient: true }`;
a call's own option still wins. The generated read-back after a write is the one exception: unless
the config says otherwise, it lets numbers and dates differ in notation (`10.5` and `"10.50"`, two
ISO formats of one instant), as an API stores a decimal or a date in its own way;
`assert: { lenient: false }` makes it exact too. `compare()` returns the list of
differences if you need them yourself, and every response's `request` holds the request as sent, with
secrets already masked, so it is safe to log.

## Sessions and cleanup

A session gives each test a client whose creations are deleted when the test ends, so runs leave
nothing behind. Runner adapters create sessions for you; this is what they do underneath:

```ts
import { createSession } from "@spectarum/core";

const session = createSession(resolveConfig(config), { categories, products }); // one per worker

const test = session.test(); // one per test
const category = await test.api.categories.create(
  { name: test.run.unique("cat") },
  { expect: 201 },
);
await test.api.products.create({ categoryId: category.body.id, ...product }, { expect: 201 });
const report = await test.close(); // DELETE the product, then the category

await session.close(); // worker records, plus anything a crashed test never closed
```

- **Newest first.** Children are deleted before their parents, so a category is never refused for
  still having products.
- **Deleted by the test?** A successful `delete` through the client takes the record off the list.
- **Status rules.** 2xx is `deleted`; 404 and 410 are `already-gone`; anything else (403, 409, 422,
  5xx, a network error) is `left-behind`, with the reason. Leftovers are always reported:

  ```text
  Cleanup: 1 deleted, 1 left behind
    - orders 7: DELETE http://store.test/api/v1/orders/7 → 409 Conflict: Paid orders cannot be deleted; refund them instead.
  ```

  `report.ok` is false when anything was left behind; `report.assertClean()` throws a `CleanupError`.
- **Headers for one test.** `test.headers({ "x-tenant-id": tenant.id, "accept-language": "ar" })`
  sends them with every request the test makes from then on (its users' and its cleanup's too),
  after the platform's own; `undefined` removes one. `session.test({ headers })` sets them from
  the start, and a case's `context.headers(…)` does the same.
- **Custom cleanup.** For something created another way, register it:
  `test.cleanup({ label: "feature flag", remove: () => flags.reset() })`. Return a response to have
  its status judged; otherwise only a thrown error counts as a failure.
- **Created another way.** A record made outside the client, by a form in a browser, say, is
  deleted like the client's own once adopted: `test.api.products.adopt(id, body)`.
- **No id, no delete.** A record whose response has no id, or whose resource has no `delete`
  operation, is reported as `left-behind` instead of being silently kept.
- **Only what the test made.** `cleanup: { onlyMarked: true }` deletes a created record only when
  it holds a `unique()` value. One the API answered with instead, such as an upsert handing back an
  existing record, is kept and reported as `kept`.
- **Waiting for the API.** `eventually(check, { timeoutMs, intervalMs, what })` runs `check` until
  it neither throws nor returns `false`, for what an API finishes later (a job, an email, a search
  index), and returns its value. Past `timeoutMs` (default 10 s) it throws an `EventuallyError`
  carrying the last try's error.

  ```ts
  const job = await eventually(async () => {
    const { body } = await api.exports.retrieve(id, { expect: 200 });
    assert.equal(body.status, "done");
    return body;
  }, { timeoutMs: 30_000, what: "the export to finish" });
  ```
- **Faster cleanup.** `cleanup: { concurrency: 4 }` deletes up to four records at once, still
  newest first, for workers that make many records. Whatever is refused is retried one by one
  afterwards, as before. Defaults to 1.
- **Response times.** `session.latency.summary()` gives p50, p95 and the slowest time per
  operation (`products.create`), from what the session's tests sent (cleanup is not counted);
  `formatLatency(rows)` prints it as a table. The Playwright and Vitest packages print it for the
  whole run with `latency: true`.
- **Keeping records.** `cleanup: false` in the config keeps everything tests create, dependencies
  too, to look at after a run; each is reported as `kept`. On a resource, `cleanup: false` keeps
  only its records, for an API that cannot remove them: the rest are still deleted, and a parent
  the kept record holds is then reported as left behind.

### Sweeping what earlier runs left

A run stopped before its cleanup (a crash, Ctrl-C) leaves its records. `sweep` finds them: it reads
each resource's table, else its list, a page at a time, and takes every record that holds a
`unique()` value. It removes each the way its resource does, by `delete` or its own `cleanup`
(deactivate, archive):

```ts
import { resolveConfig, sweep } from "@spectarum/core";

const report = await sweep(resolveConfig(config), resources, {
  dryRun: true, // list them, remove nothing
  olderThan: 3_600_000, // only runs that started over an hour ago: one in progress keeps its records
  // Already deactivated by an earlier cleanup: leave them.
  skip: (resource, row) => resource === "users" && row.status === "inactive",
});
console.log(report.found, report.skipped);
```

`runId` keeps it to one run's records. Resources with no list, no way to remove a record,
`cleanup: false` or a path with parameters are skipped, and `report.skipped` says why. Pages are
read until one comes back empty or the same as the last, so an API that caps the page size is read
to the end. A page that fails, or reaching `maxPages` (default 50), is listed in `report.unread`,
and `report.ok` is then false.

## Sample data and dependencies

Give a resource one valid payload (`sample`) and say which records it needs (`dependsOn`). Then
`test.create()` builds everything in the right order, and the session deletes it after the test:

```ts
export const categories = defineResource({
  platform: "admin",
  path: "/categories",
  sample: ({ unique }) => ({ name: unique("category") }),
});

export const products = defineResource({
  platform: "admin",
  path: "/products",
  retrieve: { response: Product },
  create: { body: ProductCreate },
  dependsOn: { categoryId: categories }, // create a category, send its id as categoryId
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 49.9 }),
});

const product = await test.create(products, { price: 10 }); // typed from retrieve's response
```

- **`unique(label?)`** returns a value no other test or worker in the run will produce, so unique
  constraints never collide.
- **Overrides win.** Fields you pass replace the sample; a dependency field you pass
  (`{ categoryId: 3 }`) is not created.
- **Shared dependencies.** `dependsOn: { categoryId: categories.shared() }` creates one category per
  worker, reused by its tests and deleted when the session closes. Use it only for records tests read
  and never change.
- **Business logic in code.** When a map cannot say it, `dependsOn` can be a function. It
  creates or picks what it needs and returns the fields to set; everything it creates is cleaned up
  with the test:

  ```ts
  dependsOn: async ({ create, existing, http }) => {
    const category = await create(categories);
    const sub = await create(subcategories, { parentId: category.id }); // under that category
    const product = await create(products, { categoryId: sub.id });
    await http("admin").post(`/products/${product.id}/publish`);       // steps no resource has
    return { items: [{ productId: product.id, quantity: 2 }] };
  },
  ```

  Fields the test passes still win over what the function returns.
- **Chains and path parameters.** Dependencies of dependencies are created first. A key that is a
  path parameter (`path: "/orders/:orderId/items"`, `dependsOn: { orderId: orders }`) fills the path.
- **Existing records.** See below, for APIs where tests should reuse records instead of
  creating them.
- **Build without creating.** `const { body } = await test.build(products, { name: "" })` gives the
  payload with dependencies created, e.g. to send an invalid one yourself. `dependencies` says
  which record each dependency field points at: `{ categoryId: { resource: categories, id: 3 } }`.
- **Errors say what to do:**

  ```text
  products.categoryId: cannot create categories because it has no `sample`. Give categories a `sample`, or pass `categoryId` yourself.
  products.categoryId: could not create categories. POST …/categories → 422 Unprocessable Content
    - name: This field may not be blank.
  Circular dependency: a → b → a.
  ```

### Generated data

With `data` in the config, a resource needs no `sample`: payloads are generated from its
`create.body`, valid for the schema and unique where the schema says so.

```ts
import { schemaData } from "@spectarum/data";

export default defineConfig({ platforms: { … }, data: schemaData() });
```

```ts
const ProductCreate = z.object({
  name: z.string().min(2).max(150).meta({ faker: "commerce.productName" }),
  sku: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/)
    .meta({ unique: true }),
  price: z.number().min(0).max(10_000),
  categoryId: z.int(),
});
// create(products) sends { name: "Awesome Wooden Pants", sku: "SP-TPHSNIA095FF-W0-4", price: 474.05, categoryId: 311 }
```

- **Others win, field by field.** Generated → `sample` → `dependsOn` → overrides. A field one of
  them sets is never generated, so a `sample` can cover what a schema cannot say:
  `sample: () => ({ status: "draft" })`.
- **Same data on every replay.** Each test's data is seeded from the run seed and the test's id,
  so it does not depend on which worker ran it or what ran before. A failed test says what it
  generated: `Replay with SPECTARUM_SEED=81723: - products: generated`.
- **Hints in the schema.** `faker`, `unique`, `static` and `file`: see
  [`@spectarum/data`](https://github.com/shammlo/spectarum/blob/main/packages/data/README.md).
- **Any data source.** `data` takes anything with a `generate(schema, context)` method returning
  the fields; `context.omit` lists the fields set elsewhere. The same source fills action bodies.

### Existing records

`categories.existing()` picks a random category the API already has, instead of creating one.
There are no fixed ids: ids differ between environments and seeded records change, so a hard-coded
`3` is a flaky test waiting to happen.

```ts
dependsOn: {
  categoryId: categories.existing(), // any category
  roleId: roles.existing({ query: { search: "viewer" }, where: { isActive: true } }),
  warehouseId: warehouses.existing({ orCreate: true }), // create one if none exists
},
```

- **`query`** is sent with the list request; **`where`** filters the returned records, leniently
  (`"10.50"` matches `10.5`, `ACTIVE` matches `active`). A list or table that states
  `pagination: true` is asked for 100 rows a page, and up to five pages are read while none will
  do; one that does not is read once. Use `query` to narrow large collections.
- **Never another test's record.** Records with a value made by `unique()` are skipped, so a test
  never picks a record another worker is about to change or delete. That only works if the records
  tests make carry one: `existing()` refuses a resource whose `sample` and body give no `unique()`
  value (`sample: ({ unique }) => ({ name: unique("role") })`, or a field marked
  `.meta({ unique: true })`), since its test-made records look like the API's. Pass
  `allowUnmarked: true` for a resource no test creates while others pick it.
- **Reproducible.** Picks are seeded. `test.describeReplay()` says what was picked, and runner
  adapters print it when a test fails:
  `products.categoryId: picked categories 12 (3 of 40), seed 81723`. Run again with
  `SPECTARUM_SEED=81723` to make the same picks.
- **Clear when empty.** With nothing to pick, the test fails before its request, naming the
  endpoint, the filter and the fix.
- **Per platform.** `dependencies: "existing-or-create"` in the platform config makes every plain
  dependency (`categoryId: categories`) pick first, e.g. against a shared staging API. `shared()` and
  `existing()` on the resource always win.
- **Pick, or create.** `warehouses.existing({ orCreate: true })` picks one, and creates one when
  none matches. A run never falls back the other way: a test that needs its own record fails when
  creating it fails, instead of quietly testing one that was already there.
- **Nested resources.** `existing()` on `/pricing-profiles/:profileId/details` first fills the
  path from the resource's `dependsOn`, then picks from the list under it. Pass
  `params: { profileId: 3 }` to choose the parent yourself.

### Each operation's own `dependsOn`, and the record it works on

Every key of `dependsOn` is a blank to fill. On the resource, it is for every operation. On an
operation, it adds to the resource's: a new key is added, the same key replaces the resource's,
and `false` drops one for that operation.

```ts
import { defineResource, self } from "@spectarum/core";

export const staff = defineResource({
  platform: "admin",
  path: "/staff",
  dependsOn: { roleId: roles.existing() }, // every operation
  create: { body: StaffCreate },
  update: {
    body: StaffProfile,
    dependsOn: {
      roleId: roles.existing({ where: { name: "Viewer" } }), // update's own, over the resource's
      id: self.existing({ orCreate: true }), // which member to update
    },
  },
  delete: true,
});
```

- **`id` is the record.** Retrieve, update, patch, delete, actions, flows and the list's
  "includes the record" work on the record `id` gives; the test gets it whole as `record`.
  Without one it is a new record, made by `create` with create's own `dependsOn`.
- **`self`** is the resource being defined, which cannot name itself yet: `self` creates one,
  `self.existing()` picks one, `find(self, { … })` finds one.
- **Only what an operation uses.** A key is filled for an operation only when its path or body
  has it: a patch whose body has no `categoryId` does not create a category. A body that allows
  extra fields, or cannot be read as JSON Schema, takes every key.
- **Every key is used somewhere.** A key that is not `id`, not in the path and in no body that is
  sent fails where it is written, naming the fields there are: `roleld`, or `role_id` for a body's
  `roleId`, would otherwise be skipped without a word.
- **A key can be a function**, for what a map cannot say. For `id` it returns the record (or its
  id; a bare id is read back). A price list has a row for every product and no `create`, so its
  tests make a product and find that product's row:

  ```ts
  export const priceList = defineResource({
    platform: "admin",
    path: "/price-list",
    dependsOn: {
      id: async ({ create, find }) => find(self, { productId: (await create(products)).id }),
    },
    list: { response: PriceRow },
    update: { body: z.object({ price: z.number().min(0) }) },
  });
  ```

  `find(resource, where)` returns the first row matching `where` from its list, made by a test or
  not; `existing()` never takes a record a test made.
- **A parent for every operation.** On a nested resource, a key that is a path parameter fills
  the path, for every operation, and can differ per operation:

  ```ts
  export const pricingDetails = defineResource({
    platform: "admin",
    path: "/pricing-profiles/:profileId/details",
    dependsOn: {
      profileId: pricingProfiles.existing({ orCreate: true }), // the table, retrieve…
      id: self.existing(),                                     // one of that profile's rows
    },
    list: { response: PricingDetail },
    retrieve: { response: PricingDetail },
    update: {
      body: z.object({ price: z.number().min(0) }),
      dependsOn: { profileId: pricingProfiles }, // change prices on a profile made for the test
    },
  });
  ```

- **No delete of what no test made.** `id: self.existing()` on `delete` is an error unless it
  says `allowDelete: true`. An `id` function on `delete` must make the record itself, with its
  `create`: one it finds or picks is an error too. `delete: { allowDelete: true }`, on the resource
  or the suite, allows both. A resource without `create` has no record of its own to change, so its
  update, patch, delete and action tests stop with an error asking for an `id`.
- **Suites, cases and actions add their own layer** with the same rules:
  `crudSuite(staff, { retrieve: { dependsOn: { id: self.existing() } } })`, an action's
  `dependsOn: { id: async ({ create, call }) => … }`, one action test's, or one invalid case's (an
  action refusing a record in the wrong state: `{ title: "refuses an archived product", dependsOn:
  { id: async ({ create, call }) => … }, expect: { status: 409 } }`). The order is the
  resource's, then the operation's, then the suite's or case's.

## Access and permissions

Permission tests need users with **exactly** some permissions. `access` in the config tells Spectarum
how to make one; it provisions each permission set once per worker and removes the users when the
worker finishes:

```ts
import { auth, defineAccess, defineConfig } from "@spectarum/core";
import { roles, users } from "./resources/access.js";

export default defineConfig({
  platforms: {
    admin: {
      /* … */
    },
  },
  access: defineAccess({
    platform: "admin",
    // Every permission there is: a list, or read from the API.
    permissions: async ({ http }) =>
      (await http.get("/permissions", { expect: 200 })).body.map((p) => p.codename),
    // A user with exactly these permissions. `create` records are cleaned up.
    provision: async ({ create, permissions, unique }) => {
      const role = await create(roles, { name: unique("role"), permissions });
      const email = `${unique("user")}@example.test`;
      await create(users, { email, password: "Pa55word!", roleId: role.id });
      return { email, password: "Pa55word!" };
    },
    login: (credentials) => auth.login({ path: "/auth/login", credentials }),
  }),
});
```

Each operation (or action) says what it needs:

```ts
export const products = defineResource({
  // …
  table: { permission: "products.view" },
  create: { body: ProductCreate, permission: ["products.add", "categories.view"] }, // both checked
  delete: { permission: "products.delete" },
});
export const publish = defineAction(products, "publish", {
  endpoint: "POST /:id/publish",
  permission: "products.change",
});
```

In a test, `as(permissions)` acts as such a user:

```ts
const viewer = await test.as(["products.view"]);
await viewer.client(products).table({ expect: 200 });
await viewer.client(products).create(body, { expect: 403 });
const everything = await test.allPermissions();
```

A user whose credentials you have (one a test just created, say) signs in through `access.login`:
`await test.as({ email, password })`. Whether they can sign in at all is `await actor.signsIn()`:
`false` when the login is rejected, as it should be with an old password or a suspended account.
The same `as` is a fixture in Playwright and Vitest tests and in an action's tests.

Where users cannot be created through an API (an external identity provider), give fixed accounts
instead, and `test.as("viewer")` signs in as one:

```ts
access: defineAccess({
  platform: "admin",
  personas: {
    viewer: auth.login({
      path: "/auth/login",
      credentials: { email: env("VIEWER_EMAIL"), password: env.secret("VIEWER_PASSWORD") },
    }),
  },
}),
```

What a user creates is deleted with the default credentials, so a user allowed to create but not to
delete leaves nothing behind. Users with the same permissions (in any order) are provisioned once per
worker. A failed provision is retried by the next test.

## Test plans

Suites are data: a tree of suites and cases that any runner can execute, or none. Building one sends
no requests and reads no environment. `crudSuite()` generates them (see [CRUD suites](#crud-suites)); you can also write them:

```ts
import { suite, testCase } from "@spectarum/core";

export default suite(
  "Products",
  [
    suite("create", [
      testCase("creates a valid record", async ({ create, api, assert, step }) => {
        const product = await step("create", () => create(products, { price: 10 }));
        const read = await api.products.retrieve(product.id);
        assert.body(read, { price: 10, status: "draft" });
      }),
    ]),
  ],
  { tags: ["api"] },
);
```

Each case gets its own context: `api`, `create`, `build`, `cleanup` and `http(platform)` bound to a
fresh test scope, `assert` whose failures carry the case's title (`Products › create › …`), and
`step(title, fn)`, which runners show in their reports.

- **Stable ids.** Every case has an id built from its titles (`products/create/creates-a-valid-record`),
  the same on every machine. Sibling titles must differ, so ids never collide.
- **Tags, skip and only.** `{ tags: ["smoke"] }`, `{ skip: "reason" }` and `{ only: true }` work on
  suites and cases, and are inherited.
- **What each generated case proves, as a tag.** Cases from `crudSuite` carry one of `happy` (an
  operation or action works: about one test each), `validation` (a request the API must reject),
  `list` (search, filters, ordering, pages) or `access` (unauthenticated, permissions, ownership, protected
  fields, personas).
  Run a quick pass on every pull request with `--grep @happy` (Vitest: `--tags-filter happy`) and
  everything nightly.
- **What a case needs from its runner.** `{ needs: ["page"] }` marks cases that need a browser, such
  as form suites. The runner gives them in the case's `fixtures` (`fixtures.page` on Playwright); a
  runner that cannot skips the case and says why. A case that never calls the API also runs without
  a session, so forms need no Spectarum config.
- **One case at a time.** `{ serial: true }` on a suite (or on a crud, form, table or detail suite)
  runs its cases one after another in one worker, never side by side, even under Playwright's
  `fullyParallel`. For cases that share state the API keeps globally: settings, counters, stats.
- **The browser a suite runs in.** `{ browser: { viewport, locale, timezone, colorScheme, mobile, userAgent } }`
  on a suite sets it for every case below it; Playwright applies it with `test.use`, and other
  runners ignore it. A bad value is an error naming it (`browser.timezone: must be an IANA time
  zone`). `browserMatrix(["mobile", "rtl"])` reads the presets in `BROWSER_PRESETS`.
- **Runners.** The Playwright and Vitest packages map suites to `describe` and cases to tests. To run
  a plan without a runner, e.g. in a script:

  ```ts
  const results = await runPlan(plan, createSession(config, resources), { tags: ["smoke"] });
  ```

  Each result has a `status`, the `error`, the `steps`, and the `cleanup` report. Cleanup always
  runs, even after a failure. A failure lists any existing records its dependencies picked, with the
  seed to replay them. `strictCleanup: true` also fails cases that leave records behind.

## CRUD suites

`crudSuite(resource, options)` turns a resource into cases. The first argument is the resource you
defined with `defineResource` (e.g. `products`); it says where the API lives, what each operation
accepts and how to make one valid record. The options say **what to test**: every operation the
resource has gets cases unless set to `false`, and naming one the resource does not have is an error
that lists the ones it has.

```ts
import { crudSuite } from "@spectarum/core";
import { products } from "../resources/products.js";

export default crudSuite(products, {}); // every operation
export const quick = crudSuite(products, { patch: false, list: false });
```

| Option     | Happy path            | Checks                                                            |
| ---------- | --------------------- | ----------------------------------------------------------------- |
| `create`   | `creates a record`    | 200/201, the fields sent come back, and are stored (read back)    |
| `retrieve` | `returns the record`  | `GET` answers 200 with the same id                                |
| `list`     | `includes the record` | a record it made is in the list, then what the list states        |
| `table`    | `includes the record` | a record it made is on page 1, then what the table states (below) |
| `update`   | `replaces the record` | 200/202, the fields sent come back, and are stored                |
| `patch`    | `changes the record`  | same as update                                                    |
| `delete`   | `removes the record`  | 200/202/204, then `GET` answers 404 or 410                        |

Each operation runs its happy path with the resource's defaults (`sample` + `dependsOn`), the
requests it must reject (see [Invalid cases](#invalid-cases)) and, for retrieve, update, patch and
delete, `answers 404 for a missing record`: the request on an id no record has, with a valid body.
The id is a large integer, or a UUID when the `retrieve` response says the id is one (`id: z.uuid()`),
so the API answers "not found" and not "invalid id"; give another with `retrieve: { notFound: { id:
"…" } }`, and `notFound: false` leaves it out. An object overrides what that operation needs:

```ts
export default crudSuite(products, {
  create: {
    valid: [
      { title: "creates a free product", data: { price: 0 } },
      {
        title: "creates in an existing category",
        dependsOn: { categoryId: categories.existing() },
      },
    ],
  },
  // Which record to work on: a new one (default), an existing one, or your own function.
  retrieve: { dependsOn: { id: self.existing() } },
  // What to send. Defaults to a freshly built payload, so every field changes.
  update: { change: { price: 59.9 } },
  patch: { change: (context, record) => ({ name: `${record.name} (renamed)` }) },
  delete: {
    // A record only your business rules can prepare.
    dependsOn: {
      id: async ({ create, http }) => {
        const product = await create(products);
        await http("admin").post(`/products/${product.id}/archive`, undefined, { expect: 200 });
        return product;
      },
    },
  },
  // Paginated lists: how to bring the record onto the first page (default: search for it).
  table: { query: (record) => ({ search: record.name }) },
});
```

A suite's `dependsOn` is for one suite. Where a resource's records always come from somewhere
else, say so on the resource or the operation (see
[Each operation's own `dependsOn`](#each-operations-own-dependson-and-the-record-it-works-on)), and
every suite, action and permission test uses it.

Create, update and patch compare what they sent with the response and with the record read back
(numbers and dates may differ in notation; the config's `assert.lenient` changes that). For fields your API changes on
purpose, and for checks of your own:

```ts
export default crudSuite(users, {
  create: {
    ignore: ["email"], // stored lowercased
    check: ({ assert }, user, sent) => assert.equal(user.email, String(sent.email).toLowerCase()),
  },
  update: { ignore: ["email"] },
});
```

`check` receives the stored record (read back when the suite also declares `retrieve`) and the payload
sent.

### Lists and data tables

The resource's `table` says what the data table can do, and the suite checks all of it. A `list`
takes the same options when it has search, filters or pages, and gets the same checks. Each
case works on fresh records, so it never depends on what else is in the database:

```ts
export const products = defineResource({
  // …
  table: {
    search: ["name", "sku"], // a fresh record is found by its own name, then by its sku
    filters: {
      status: "choices", // each value of the response schema's enum; every row matches
      categoryId: "id", // the fresh record's category: it is in the results, and only that category
      price: { kind: "range", min: "price_min", max: "price_max" },
    },
    ordering: ["price", "createdAt"], // each both ways: ?ordering=price, then -price
    defaultOrdering: "-createdAt", // the order without ?ordering
    pagination: true, // pages 1 and 2 differ; a page holds no more than its size
    // params: { search: "q", page: "p", pageSize: "limit" } when the API names them differently
    // rejects: true checks an unknown ordering field, a wrong filter value and a page past the end
  },
});

crudSuite(products, {}); // the table, with every operation
crudSuite(products, { table: { except: ["pagination"] } }); // or checks: ["search", "filters"]
```

`pagination: true` pages by number (`?page=2&page_size=20`). Other APIs page by offset or cursor,
and many say where the next page is:

```ts
pagination: "offset", // ?offset=20&limit=20
pagination: { style: "cursor", next: "meta.next_cursor" }, // ?cursor=…&limit=20
pagination: { next: "links.next", prev: "links.prev", total: "meta.total" },
```

`next` is a cursor, a page number or offset, or a link whose query is sent as is; empty or `null`
marks the last page. A cursor without `next` looks in `next_cursor`, `nextCursor`,
`meta.next_cursor`, `links.next` and `next`. When `next` or `prev` is stated, the pagination check
also asserts it: a first page with more after it has a `next` and no `prev`, a second page has a
`prev`. With `maxSize: 100`, a `page-size` check (`holds a page to 100 rows`) asks for 101 rows: the API must
refuse or give 100 at most (`size: "meta.page_size"` says where the response has its page size).
With `total`, a `pagination-meta` check (`counts its rows in its total`) reads every page
of a search for fresh records and compares the rows it found with the total. `sweep` and
`existing()` walk pages the same way, so an API that pages by cursor is swept to the end.

Filter kinds: `exact`, `choices`, `boolean`, `id`, `range`, `date-range` and `contains`. Write
filter and ordering names as your tests see the fields (`categoryId`, `-createdAt`): on a platform
with `requestKeys: "snake"` they are sent as `category_id` and `-created_at`, as bodies are, and
any query you send has its parameter names re-keyed the same way. Snake_case names are sent as
written. Fields in rows match in any casing, and `field` names a different one. Where the API describes its own search, filter and
ordering fields, `meta: "/meta"` reads them from there instead, and checks each one that is described.

APIs differ in how they spell a list query, and `params` covers the common shapes:

```ts
table: {
  params: {
    ordering: "sortBy",
    direction: "order", // ?sortBy=createdAt&order=desc instead of ?ordering=-createdAt
    directions: ["ASC", "DESC"], // when the values are not asc and desc
    filter: "filter[{field}][{op}]", // ?filter[status][eq]=active; filters are keyed by field
    operators: { contains: "like" }, // eq, ilike, gte and lte unless named here
  },
  // A meta document on another method or in another shape: map it to { search, ordering, filters }.
  meta: {
    endpoint: "OPTIONS /",
    read: (body) => ({ ordering: body.sortFields, filters: body.filters }),
  },
}
```

### Invalid cases

Requests the API must reject. Each sends a **valid payload with only what the case is about made
wrong**, so a failure means that one thing. Errors are checked by kind (`required`, `blank`,
`too_long`, `duplicate`…), so the same case passes on Django, Laravel or Express; exact messages can
be checked too.

They live on the resource, next to the body they are about, so every suite runs the same ones:

```ts
import { defineResource, duplicate, unknownReference } from "@spectarum/core";

export const products = defineResource({
  // …
  dependsOn: { categoryId: categories }, // → "rejects unknown categoryId": an id no record has
  create: {
    // Its rules give one case each: missing name, name of 151 characters… A field marked
    // `.meta({ unique: true })` gives "rejects duplicate sku": created once, sent again.
    // Unique within a parent: `.meta({ unique: { scope: "warehouseId" } })`; on update and
    // patch the value is copied from a record in the target's warehouse.
    // Optional fields sent together: `latitude: z.number().optional().meta({ requiredWith:
    // "longitude" })` gives "rejects latitude without longitude" (on create and update).
    // A union body (`z.discriminatedUnion("kind", …)`): fields every branch shares get their
    // cases once; the others per branch, sent with its `kind` ("… when kind is pickup"). A
    // payload is always built as the branch its overrides name, never a mix.
    body: ProductCreate,
    negative: { expect: { status: 422 } }, // added to each of those
    invalid: [
      // what a schema cannot know
      {
        id: "PROD-IV-POST-02",
        title: "rejects an empty body",
        data: {},
        defaults: false, // send `data` alone: no sample, no dependencies
        expect: { status: 422, errors: { name: "required", categoryId: "required" } },
        message: "Should not create a product with missing required fields.",
      },
      { ...duplicate("name"), skip: "API bug 123" },
    ],
  },
  update: { invalid: [unknownReference("categoryId")] },
});
```

A suite runs, for each write, the happy path, the generated cases and the `invalid` list. Create's
cases are always generated; `update` and `patch` get their own when they state their own `body`,
and otherwise share create's rules and its cases (`negative: true` turns them on anyway). A written
case with the title of a generated one replaces it, e.g. `{ ...duplicate("sku"), expect: { status:
409 } }` for an API that answers 409 (or `negative: { duplicates: { expect: { status: 409 } } }` for
all of them). In a suite, `invalid: [...]` adds to the operation's set for that suite (a case with
the title of one in the set replaces it), `invalid: { only: [...] }` runs those cases alone,
`invalid: false` drops them all, and `valid: false` drops the happy path.

The helpers: `missing`, `blank`, `nullValue`, `tooLong`, `tooShort`, `tooSmall`, `tooLarge`,
`invalid(field, value, kind)`, `duplicate` and `unknownReference`. Field names match in either casing:
`categoryId` finds an API's `category_id` error.

#### Nested fields

A dotted name reaches a field inside an object or a list, in `data`, `without`, `expect.errors` and
the helpers. The rest of the valid body stays as it was, so only that field is wrong:

```ts
invalid: [
  // the first item's quantity; the item's product and the other items stay valid
  { title: "rejects an item with quantity 0", data: { "items.0.quantity": 0 },
    expect: { status: 422, errors: { "items.0.quantity": "too_small" } } },
  missing("shippingAddress.city"), // the address without its city
  blank("user.email"),
],
```

The API's error is matched at the same path, in any casing and in any of the shapes the error
adapters read (`{"shipping_address": {"city": [...]}}`, `/shippingAddress/city`,
`shipping_address.city`). Leaving out a field whose object is not in the valid body would change
nothing, so that case fails and says to fill the object in the `sample`.

#### Cases from the schema

| Constraint                | Case                                                                  |
| ------------------------- | --------------------------------------------------------------------- |
| required                  | `missing` → `required`                                                |
| `minLength` / `maxLength` | one character too short (`blank` for 1) / too long                    |
| `minimum` / `maximum`     | one step past it (`multipleOf`, else 1); exclusive bounds: the bound  |
| `enum`                    | `"not-a-<field>"` → `invalid_choice`                                  |
| `format` / `pattern`      | `"not-an-email"`, or a value of valid length that does not match      |
| `.meta({ unique: true })` | `duplicate` → `duplicate`                                             |
| a `dependsOn` map key     | `unknownReference` → `unknown_reference` (a UUID for `z.uuid()`)      |
| a nested object           | the same rules for each of its fields: `rejects missing address.city` |

Empty strings, formats and patterns are worded differently on every backend, so those cases check
that the field is rejected, not which kind of error it reports. Nested objects are followed four
levels deep; lists are not, as how many items a valid body has is not known (write those cases with
`"items.0.quantity"`). `negative: { fields: ["name"] }` or `{ except: ["sku"] }` narrows them, and an
object's name covers its fields: `{ except: ["address"] }`; `{ duplicates: false }` or `{ references: false }` leaves out
those two kinds, e.g. for a field unique only to keep tests apart; `negative: false` turns them all
off. Values are fixed, never random,
so a plan is the same on every run. `negativeCases(resource, { operation: "update" })` returns them
as a list, for a case of your own.

Coming from a hand-built `InvalidTest`:

| `InvalidTest`                                    | Spectarum                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `testId: "[PROD-IV-POST-02]"`                    | `id: "PROD-IV-POST-02"` (shown after the title)                                                    |
| `description`                                    | `title`                                                                                            |
| `testType` + `expectedResult`                    | `expect.errors: { name: "required" }` (by kind, any backend)                                       |
| exact messages in `expectedResult`               | `expect.errors: { name: { message: "This field is required." } }`, `expect.message`, `expect.body` |
| `statusCode`                                     | `expect.status` (default: any 4xx)                                                                 |
| `assertionMessage`                               | `message`                                                                                          |
| `omit`                                           | `skip: true` or `skip: "reason"`                                                                   |
| `isolate`                                        | `only: true`                                                                                       |
| `skipRequestParams` / `skipDependencyInjection`  | `defaults: false`                                                                                  |
| `setupDuplicate`                                 | `duplicate: true`, or nothing: `.meta({ unique: true })` generates it                              |
| `ErrorModelTypes.NOT_FOUND` on get/update/delete | nothing: `answers 404 for a missing record` is generated                                           |

### Requests without credentials

`unauthenticated: true` checks that every operation and action in the suite answers 401 without
credentials. The record and payload are made with credentials first, so the rejection can only be
about the missing ones:

```ts
crudSuite(products, { unauthenticated: true });
// APIs that answer 403, or only some operations:
crudSuite(products, { unauthenticated: { operations: ["list", "create"], status: [401, 403] } });
```

To have this and other checks in every suite, turn them on in the config, for the API and the web
apart: `suites: { api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's
own setting wins: `crudSuite(notes, { permissions: false })`.

### Permissions

With `access` in the config and a `permission` on the operations (see
[Access and permissions](#access-and-permissions)), `permissions: true` tests each operation and
action in the suite that states one, twice over:

```
products › permissions › create allowed with only [categories.view, products.add]
products › permissions › create denied without products.add
products › permissions › create denied without categories.view
products › permissions › delete allowed with only [products.delete]
products › permissions › delete denied without products.delete
```

- **Allowed with only what it needs** catches an operation that quietly needs more than the resource
  says.
- **Denied without P** grants every other permission, so it catches an endpoint that forgets to check P
  or accepts a broader one. An operation that needs several permissions gets one case per permission.
- **Any one of several:** `permission: { anyOf: ["orders.view", "reports.view"] }` gets "allowed
  with only" each of them, and one "denied without any of" them.

```ts
crudSuite(products, { permissions: true });
// Pick operations and actions (sent with a valid body on a fresh record) and the denied status:
crudSuite(products, {
  actions: [publish],
  permissions: { operations: ["create", "publish"], denied: [403, 404] },
});
```

The record and payload are made with the default credentials first, so each case's outcome depends
only on who sends the request.

**Records that belong to one user.** `ownership: true` makes a record as one user, then tries every
operation and action on it as another **with the same permissions**, who must be refused (403 or 404)
and must not find it in the lists. The owner reads the record before, so a refusal is about who asks,
and after, so a refused change that was saved anyway fails too:

```ts
crudSuite(savedViews, { ownership: true });
// Records shared in a team or tenant: give an account from outside it.
crudSuite(invoices, { ownership: { owner: "acmeClerk", other: "globexClerk" } });
```

In your own tests, `as(["notes.view"], { user: "ben" })` gives a second user with the same permissions.

**Fields a request must not set.** `protectedFields: true` adds each field the `retrieve` response has
and the body does not (`id`, `createdAt`, `role`) to a valid create, update and patch. The API must
refuse it or leave the field alone. Refusing only the value ("not a valid choice") fails: the API read
the field. Name fields no response shows, and who sends the requests:

```ts
crudSuite(staff, { protectedFields: true });
crudSuite(users, {
  protectedFields: { fields: { role: "admin" }, operations: ["patch"], as: "editor" },
});
```

**Values at the limit.** `boundaries: true` sends each field of a write's body exactly at its limits (a
`max(100)` name of 100 characters, a `min(0)` price of 0). The API must accept it and store it whole.
The invalid cases only show that one past a limit is refused.

**Fixed accounts.** Where users cannot be provisioned, list `personas` in `access` and say what each
may do:

```ts
crudSuite(products, {
  actions: [publish],
  personas: { viewer: { list: 200, retrieve: 200, create: 403, delete: 403, publish: 403 } },
});
```

### Actions

An endpoint beyond CRUD (publish, change a password, assign a role) is declared once, with
`defineAction`: the call, what it accepts and answers, who may make it, and how to prove it worked.
Every test calls it by that one name, and a suite that lists it runs its tests.

```ts
// staff.actions.ts
import { defineAction } from "@spectarum/core";
import { z } from "zod";
import { staff } from "./staff.ts";

export const changePassword = defineAction(staff, "changePassword", {
  endpoint: "POST /:id/change-password", // relative to the resource's path
  body: z.object({ password: z.string().min(8) }), // valid bodies, and its invalid cases
  response: z.object({ ok: z.literal(true) }), // checked on every call
  permission: "staff.change_password",
  tests: {
    // `record` is the member; `createdWith` the payload that created it, password included.
    "only the new password signs in": async ({ send, as, assert, record, createdWith }) => {
      await send({ body: { password: "N3w-passw0rd!" } }, { expect: 200 });
      const now = await as({ email: record.email, password: "N3w-passw0rd!" });
      assert.ok(await now.signsIn(), "the new password signs in");
      const before = await as({ email: record.email, password: createdWith.password });
      assert.ok(!(await before.signsIn()), "the old password no longer signs in");
    },
  },
});

// staff.suite.ts
export default crudSuite(staff, { actions: [changePassword], permissions: true });
```

```
staff › actions › changePassword › only the new password signs in
staff › actions › changePassword › rejects missing password
staff › actions › changePassword › rejects password of 7 characters
staff › permissions › changePassword allowed with only [staff.change_password]
staff › permissions › changePassword denied without staff.change_password
```

| Option       | What it does                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| `endpoint`   | Method and path, relative to the resource's: `:id` and the resource's own params are filled for you     |
| `body`       | What it accepts: generated for `send()` and the cases, and one invalid case per rule                    |
| `response`   | What a success holds: checked on every call, and the type `call` returns                                |
| `permission` | What a user needs: used by the suite's `permissions` and `personas`                                     |
| `multipart`  | Send multipart/form-data even without a file (upload endpoints)                                         |
| `tests`      | How to prove it worked, by title; each gets a fresh record and the payload that created it              |
| `dependsOn`  | What its tests need; `id` is the record they act on: a new one (default), `self.existing()`, a function |
| `sample`     | A valid body for a record, when one cannot be generated: `(context, record) => ({ … })`                 |
| `negative`   | The cases from `body`'s rules: on by default; `false`, or options as for create                         |
| `invalid`    | Requests it must reject besides those                                                                   |
| `expect`     | The status a success answers, for its permission tests. Defaults to any 2xx                             |

A test gets one object: the case's context (`as`, `call`, `create`, `assert`…) with `record`, the
record it acts on, `createdWith`, the payload that created it, `send(input?, options?)`, which
sends this action for the record (path parameters from the record, the body a valid one unless
given), and `sample()`, that valid body. Anywhere else, `call(action, { id, body })`
sends it: on `api.call`, a case's `context.call`, an actor (`(await test.as([...])).call(...)`), and
in `dependsOn` functions, so an order can depend on a published product:

```ts
dependsOn: async ({ create, call }) => {
  const product = await create(products);
  await call(publish, { id: product.id }, { expect: 200 });
  return { productId: product.id };
},
```

`flows` test what spans several calls, on one record:

```ts
crudSuite(orders, {
  flows: {
    "a paid order can be refunded, not cancelled": async ({ call }, order) => {
      await call(pay, { id: order.id }, { expect: 200 });
      await call(cancel, { id: order.id }, { expect: 409 });
      await call(refund, { id: order.id }, { expect: 200 });
    },
  },
});
```

### Everything else

- **Tags, skip and only** work on the suite, on each operation and on each case:
  `{ update: { skip: "API bug 123" } }`.
- **More cases:** `cases: [testCase(...), suite(...)]` adds your own at the end.
- **Nested resources** (`/orders/:orderId/notes`) work like any other: with `dependsOn: { orderId: orders }`
  every case creates its own parent and fills the path. A record an `id` function returns fills the
  path from its own fields (`orderId`), else from `dependsOn`.
- **Fields compared** after create and update are the ones sent that the record also has: write-only
  fields (passwords) and ids the API expands into objects are skipped.
- **Operations the resource does not have** are an error, so a typo cannot silently skip tests.
- **Strict schemas.** `strict: true` on the resource (or `retrieve: { strict: true }`) fails a
  response with a field its schema does not describe, such as a password hash or an internal id,
  instead of letting it through: `passwordHash is not in the schema (strict)`. A schema that
  allows extra fields (`z.looseObject`) still allows them.
- **Response headers.** `responseHeaders` on the resource or an operation lists headers every
  successful response must have: a value, a pattern, `true` (present), `false` (absent) or a
  function.

  ```ts
  defineResource({
    responseHeaders: { "cache-control": /no-store/, "x-content-type-options": "nosniff", server: false },
    create: { responseHeaders: { location: /^\/products\/\d+$/ } },
  });
  ```

  A response that breaks one throws a `ResponseHeaderError` listing each problem, with
  secrets masked.
- **Idempotency keys.** `create: { idempotency: true }` sends an `Idempotency-Key` and adds
  `replays a create with the same Idempotency-Key`: the same request twice makes one record.
  `idempotency: { header: "x-request-id", conflict: 422 }` names the header and checks that the
  same key with another body is refused.
- **Old versions.** `versioned: true` on a resource says its API refuses a change made from an old
  version, by `ETag` and `If-Match` (412); `versioned: { field: "version" }`, by a field in the body
  (409 or 412). Update and patch each get `refuses a change to an old version`: a second change, sent
  with the version read before the first, must be refused and change nothing.
- **Soft deletes.** `delete: { soft: true }` checks that a deleted record leaves the table (or
  list) as well as answering 404; `soft: { includeDeleted: { include_deleted: true } }` also
  checks that the table still shows it when asked. Both look for it by its first `search` field.
- **CORS.** `cors: { origin: "https://admin.example.com" }` adds `allows <operation> from <origin>`
  per operation: a preflight (`OPTIONS`) must allow the origin, the method and the headers the app
  sends (`authorization` and `content-type` unless `headers` says). `credentials: true` no longer
  counts `*` as allowed, and `refuses: "https://evil.example"` checks that another origin is not.
- **Unknown options** on a resource, an operation, an action or a suite are an error that names the
  nearest known one (`dependOn`: did you mean `dependsOn`?), as plain JavaScript or a cast would
  otherwise drop them without a word.
- **Cleanup** deletes newest first, then retries what was left behind while anything else was still
  deleted: an update that moves a product to a new category leaves that category deletable only after
  the product is gone.

In your own cases, `context.client(resource, params?)` gives the typed client of any resource, and
`context.build(resource, data, { dependsOn })` changes the dependencies for one payload.
