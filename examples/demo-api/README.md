# Spectarum Store: demo API

A small but realistic REST API that every Spectarum example and integration test runs against.
It has no external services: data lives in memory and `POST /__reset` restores the seed.

```bash
pnpm demo:api                       # http://localhost:4010
PORT=5000 DEMO_ERROR_FORMAT=problem DEMO_TOKEN_TTL=30 pnpm demo:api
```

`pnpm demo:api` reads its settings from [.env.development](.env.development) (committed; tokens last a
day), then from `.env` beside it for your own overrides (ignored by git). Variables set in the shell win
over both. Without either file, tokens last 15 minutes.

## Why it exists

A testing framework is only as credible as the backend it is tested against. The demo API deliberately
includes the things that make real APIs hard to test:

| Behavior                                                                                                      | Where                                    |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Bearer login, distinct 401 codes for missing / invalid / **expired** tokens (short TTL via `DEMO_TOKEN_TTL`)  | `/api/v1/auth`                           |
| Django-style permissions per method (`products.view/add/change/delete`), some operations needing two → 403    | all `/api/v1` resources                  |
| Roles and users that tests can create, to test "only what it needs" and "everything except P"                 | `/api/v1/roles`, `/api/v1/users`         |
| A staff page: table rows and a richer detail record, actions with permissions of their own, suspended sign-in | `/api/v1/staff`                          |
| A second API with users of its own: customers, apart from the staff, each seeing their own orders alone       | `/api/customer/v1`                       |
| An app told to update when its user agent says it is too old (`426`)                                          | `/api/customer/v1`                       |
| API-key auth                                                                                                  | `/api/partner/v1/products` (`X-Api-Key`) |
| Unique constraints, foreign keys, patterns, enums, min values, blank vs. missing vs. null                     | categories, products                     |
| Every invalid field reported at once; nested per-item errors                                                  | products, orders                         |
| Two error formats: DRF-style and RFC 9457 `problem+json` (`DEMO_ERROR_FORMAT`)                                | everywhere                               |
| `201` + `x-content-id` header on create, `{ data }` envelopes, snake_case                                     | create endpoints                         |
| Pagination, search, ordering, exact filters, `meta` document, strict 422 on bad filters                       | list endpoints                           |
| Plain-array listing (no envelope)                                                                             | `GET …/all`                              |
| Multipart file upload with type/size validation, alone or with the record's fields in one request             | categories, staff                        |
| State transitions and business-rule conflicts (`409`)                                                         | publish/archive, pay/cancel/refund       |
| A nested resource (a note of another order is a 404)                                                          | `/api/v1/orders/:orderId/notes`          |
| Delete protection (`409 protected`) that forces correct cleanup order                                         | categories, customers, paid orders       |
| Soft delete: a trash, restore (409 when the record no longer fits), delete for good                           | products                                 |
| Optimistic locking: `ETag` on every record, `If-Match` on `PUT`/`PATCH`, `412` when it is stale               | every CRUD resource                      |
| A bulk import, all rows or none, errors per row and column (`rows.3.price`)                                   | `POST /api/v1/products/import` (CSV)     |
| A background job: `202` + `Location`, polled with `Retry-After`, then a file download                         | `POST /api/v1/products/export`, `/jobs`  |
| Records private to their owner: `404` to anyone else, an admin too                                            | `/api/v1/saved-views`                    |
| Date range filters (`created_after`, `created_before`) and list fields (tags, channels)                       | orders, activity, products               |
| Rate limiting: five failed sign-ins lock the account for 30 seconds (`429` + `Retry-After`)                   | `/api/v1/auth/login`                     |
| A password reset by email, the email kept in an outbox instead of sent                                        | `/api/v1/auth/password-reset`            |
| An audit log written by middleware after every successful change                                              | `/api/v1/activity`                       |

## Demo accounts

| Role   | Email                    | Password           | Permissions    |
| ------ | ------------------------ | ------------------ | -------------- |
| admin  | `admin@spectarum.store`  | `spectarum-admin`  | all            |
| viewer | `viewer@spectarum.store` | `spectarum-viewer` | every `*.view` |

The shop's customers sign in to an API of their own, `/api/customer/v1`, as its app does:

| Customer     | Email              | Password         |
| ------------ | ------------------ | ---------------- |
| Lena Fischer | `lena@example.com` | `spectarum-lena` |
| Omar Haddad  | `omar@example.com` | `spectarum-omar` |

Partner API key: `demo-partner-key`. These exist only in this demo's in-memory store.

## Permissions

Each method needs its own permission: `GET` → `<collection>.view`, `POST` → `.add`, `PUT`/`PATCH` →
`.change`, `DELETE` → `.delete`, and actions (`POST /:id/publish`) → `.change`. Some need a second one:
creating a product needs `categories.view`, an order `products.view`, a user `roles.view`. A role in use
cannot be deleted (409); deleting a user ends its sessions.

Staff actions each need their own permission rather than `staff.change`: changing a password needs
`staff.change_password`, assigning a role `staff.assign_role` and `roles.view`, changing a status
`staff.change_status`. Creating and editing staff need `roles.view` too.

## Staff

`/staff` and `/users` are the same people, as an admin's staff page shows them:

- `GET /staff` returns table rows (`id, name, email, role_id, status, created_at`), searchable by
  name and email, filtered by `status` and `role_id`, ordered by `name`, `email` or `created_at`.
- `GET /staff/:id` returns the detail page's record: a row with `role: { id, name }` and `updated_at`.
- `GET /staff/all` is a plain array of `{ id, name, email }`, for dropdowns.
- `POST /staff` takes `{ name, email, password, role_id }`; `PUT` and `PATCH` take the same without
  the password.
- `POST /staff/:id/change-password` `{ password }` signs the member out everywhere.
- `POST /staff/:id/assign-role` `{ role_id }`.
- `POST /staff/:id/change-status` `{ status: "active" | "suspended" }`: a suspended member is signed
  out, and signing in answers 403 `account_suspended`. Asking for the status a member already has
  is a 409.

## Endpoints

```
POST   /api/v1/auth/login                 GET /api/v1/auth/me
GET    /api/v1/{categories,products,orders}          paginated list  ?page&page_size&search&ordering&<filters>
GET    /api/v1/{categories,products,orders}/list     the same list, where Spectarum's `list` looks by default
                                                     (every collection below answers at `…/list` too, except staff's `/all`)
GET    /api/v1/{categories,products,orders}/meta     filters / ordering / search metadata
GET    /api/v1/{categories,products}/all             plain array
GET    /api/v1/{resource}/:id             POST /api/v1/{resource}
PUT    /api/v1/{categories,products}/:id  PATCH /api/v1/{categories,products}/:id
DELETE /api/v1/{resource}/:id
POST   /api/v1/categories/:id/image       (multipart: image; POST and PUT|PATCH /categories take it too)
POST   /api/v1/products/:id/{publish,archive}
DELETE /api/v1/products/:id               moves it to the trash
GET    /api/v1/products/trash             POST /api/v1/products/:id/restore   DELETE /api/v1/products/trash/:id
POST   /api/v1/products/import            (multipart: file, a CSV)
POST   /api/v1/products/export            202, Location: /api/v1/jobs/:id
GET    /api/v1/jobs/:id                   GET /api/v1/jobs/:id/download (409 not_ready until done)
GET|POST /api/v1/saved-views              GET|PUT|PATCH|DELETE /api/v1/saved-views/:id   { name, section, query }   (your own only)
POST   /api/v1/saved-views/:id/pin
GET|POST /api/v1/customers                GET|PUT|PATCH|DELETE /api/v1/customers/:id   { name, email, phone, city }
GET    /api/v1/activity  /meta            ?actor_id&resource&created_after&created_before
POST   /api/v1/auth/password-reset        { email }   POST /api/v1/auth/password-reset/confirm { token, password }
POST   /api/v1/orders/:id/{pay,cancel,refund}
GET|POST /api/v1/orders/:orderId/notes    GET|PUT|PATCH|DELETE /api/v1/orders/:orderId/notes/:id   { text }
GET    /api/v1/permissions                every permission code
GET|POST /api/v1/roles                    GET|PUT|DELETE /api/v1/roles/:id      { name, permissions[] }
GET|POST /api/v1/users                    GET|DELETE /api/v1/users/:id          { email, password, role_id }
GET    /api/v1/staff  /all  /meta  /:id   POST /api/v1/staff   PUT|PATCH|DELETE /api/v1/staff/:id
POST   /api/v1/staff/:id/{change-password,assign-role,change-status}
GET    /api/partner/v1/products           (X-Api-Key)
POST   /api/customer/v1/auth/sign-up      { name, email, password }   POST /api/customer/v1/auth/login
GET|PATCH /api/customer/v1/me             { name, phone, city }
GET    /api/customer/v1/products  /:id    what is on sale, to anyone   ?search&category_id&ordering
GET|POST /api/customer/v1/orders          GET /api/customer/v1/orders/:id   POST …/:id/cancel   (your own only)
POST   /__reset                           GET /health
GET|DELETE /__outbox                      the emails the API "sent" (where /__reset is allowed)
```

Programmatic use (in-process, no network), as the tests do:

```ts
import { createApp } from "@spectarum-examples/demo-api";
const app = createApp({ errorFormat: "problem", tokenTtlSeconds: 5 });
const res = await app.request("/health");
```
