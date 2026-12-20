# demo-web-react

Spectarum Store's web pages again, built the way many teams build them today: React, Vite,
[shadcn/ui](https://ui.shadcn.com) on [Base UI](https://base-ui.com), react-hook-form with zod,
TanStack Table, React Router and sonner. The pages demo-web has keep its URLs, labels, button
names and messages, so the same specs run against both; the pages after them are this app's own.

```sh
pnpm start          # builds the app, then serves it on http://localhost:4021/app
pnpm dev            # Vite with the demo API inside it, on http://localhost:5173/app
pnpm test:e2e       # demo-web's signup suite against this app
```

`pnpm start` serves the app under `/app`, the demo API under `/api` and uploaded images under
`/media` from one server (`server/server.ts`); `pnpm dev` runs the demo API inside Vite's server,
or sends `/api` to `API_ORIGIN` when it is set. The login page lists the demo accounts:
`admin@spectarum.store` / `spectarum-admin` (every permission) and `viewer@spectarum.store` /
`spectarum-viewer` (every `.view`). Data lives in memory; `POST /__reset` puts it back.

demo-qa's web specs run against this app with `pnpm --filter @spectarum-examples/demo-qa qa:web:react`.

Pages shared with demo-web:

| Page                                          | What it uses                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `/app/login`                                  | Field, Input, Button, a show-password toggle, demo accounts that fill the form                                             |
| `/app/products/new`, `/app/products/:id/edit` | react-hook-form and zod, FieldError, Select, RadioGroup                                                                    |
| `/app/categories/new`                         | data-spectarum-* hooks, Textarea, a file Input                                                                             |
| `/app/staff`                                  | TanStack Table with server-side search, filters, sorting and pages, a row actions menu, Dialog, AlertDialog, sonner toasts |
| `/app/staff/:id`                              | a detail list; change password, assign role, suspend or activate, upload a picture, each behind its permission             |
| `/app/signup`, `/app/welcome`                 | native validation through Base UI's hidden inputs: Checkbox, Switch, Select (single and multiple), RadioGroup              |

This app's own:

| Page                                        | What it uses                                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `/app/dashboard`                            | counts, stock under each product's reorder level, the latest orders and recent activity, read from the lists the user may see                  |
| `/app/products`, `/app/categories`          | `DataTable`: search, filters, sort headers, pages, a Columns menu, row selection and bulk delete, a row actions menu (publish, archive)        |
| products' More details                      | a Markdown editor (Write / Preview Tabs), a multiple Combobox with chips, a CheckboxGroup, a Slider, a NumberField, a date picker              |
| products' edit pages                        | ETag and If-Match: a 412 when someone else saved first, with the latest version one click away                                                 |
| `/app/products` Import, Export              | a CSV import with its errors per row and column; an export as a job (202, poll, download)                                                      |
| `/app/products/trash`                       | soft delete: restore, or delete for good                                                                                                       |
| `/app/categories/:id/edit`                  | a file Input with a preview of the picked image, sent with the fields in one multipart request                                                 |
| `/app/customers`                            | a table and a dialog form; each customer's orders                                                                                              |
| `/app/orders`, `/app/orders/:id`            | state transitions (pay, cancel, refund) with the API's 409s as toasts; notes, a nested resource; a date range filter; a card form in an iframe |
| `/app/orders/new`                           | line items as rows (useFieldArray), a Combobox the server searches (customers), a Switch that shows the address; per-row errors                |
| `/app/roles`, `/app/roles/new`, `/:id/edit` | a grid of permission Checkboxes, by area and all at once (indeterminate states)                                                                |
| `/app/activity`                             | the activity log: who changed what, filtered by person, collection and date                                                                    |
| `/app/profile`                              | the user's own picture, details and password (`/auth/me`, no permission needed)                                                                |
| `/app/forgot-password`, `/app/outbox`       | a password reset by email: the demo API keeps the emails it sends in an outbox (`/__outbox`) instead of sending them                           |

Lists keep their search, filters, sort and page in the URL, so a table can be linked to, reloaded
and walked back through. Five failed sign-ins lock the account for 30 seconds (429 with
Retry-After), and the login page counts down.

Around them: shadcn's Sidebar (links by permission) with a NavUser menu (profile, theme, text
direction, log out), ⌘K to go to any page, light and dark themes, a right-to-left layout (logical
`ms-`/`pe-`/`text-start` classes and Base UI's DirectionProvider), and an error page for routes
that throw.

[React Compiler](https://react.dev/learn/react-compiler) memoizes the components at build time
(`@rolldown/plugin-babel` with `reactCompilerPreset()` in `vite.config.ts`), so the app's own code
has no `useMemo` or `useCallback`.

The components in `src/components/ui` come from the shadcn registry (`components.json`, style
`base-nova`) and are kept as they come, but with logical classes for right-to-left;
`combobox.tsx` is trimmed to the parts the app uses, and `badge.tsx` adds success and warning
variants.
