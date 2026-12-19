# Spectarum Store: web pages

Plain HTML pages on top of the [demo API](../demo-api/README.md), for testing Spectarum's form,
data table and detail page specs.
No framework and no build step: each page is an HTML file and a small script, so what a test sees is
exactly what is written here.

```bash
pnpm --filter @spectarum-examples/demo-web dev   # http://localhost:4020/app
```

Sign in with the demo admin (`admin@spectarum.store` / `spectarum-admin`). The API is served on the
same port, under `/api`.

## Why these forms

Each form exposes its fields and errors in a different way, so the same spec can be tested against all
of them:

| Page                     | Fields found by        | Errors exposed by                                       | Also                                                                                           |
| ------------------------ | ---------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/app/products/new`      | label, role            | `aria-invalid` + `aria-errormessage`                    | client checks for required fields, the API's errors on the right field, ARIA combobox, radios  |
| `/app/products/:id/edit` | label, role            | as `/app/products/new`                                  | opens with the product's values, a category already chosen, saves with `PATCH`                 |
| `/app/categories/new`    | `data-spectarum-field` | `data-spectarum-error` (no ARIA)                        | textarea, image upload (the category is created before the upload can fail)                    |
| `/app/signup`            | label, role            | native constraint validation only (`validationMessage`) | conditional required field, date, time, select, multiselect, colour, custom switch, no backend |
| `/app/staff`             | label, role            | `aria-invalid` + `aria-errormessage`, in a dialog       | a data table (below); add and edit in a `<dialog>`, edit opened from a row, saves with `PUT`   |

The staff page is an admin module's usual list page: a data table with a search box, two filters
(status, role), sort buttons in the column headers (`aria-sort`), five rows a page with Previous and
Next, a row link to the member's detail page (`/app/staff/:id`, values in `dt`/`dd`), Edit and
Delete in each row, delete behind a confirm dialog (`role="alertdialog"`), toasts in a
`role="status"` region, and buttons shown only to users with the permission they need. A user
without `staff.view` sees a `role="alert"` message instead of the page.

The combobox follows the WAI-ARIA combobox pattern: `role="combobox"` controls a `role="listbox"` of
`role="option"` items, opened by click or the arrow keys. The switch is a button with
`role="switch"` and `aria-checked`, not a checkbox.

## Tests

`pnpm --filter @spectarum-examples/demo-web test:e2e` runs the tests in Chromium
(`pnpm exec playwright install chromium`):

- `products.spec.ts`, `categories.spec.ts` and `signup.spec.ts`: hand-written Playwright tests that
  pin down how each page behaves.
- `forms.spec.ts`: each form filled and checked from its spec in [`forms/`](forms), with no locators.
- `form-suites.spec.ts`: every case each spec implies, one test per case, from `formSuite`.

The category suite finds a real fault, kept on purpose: the page creates the category before the API
checks its image, so an image the API rejects leaves a category behind. Its two image cases are
skipped with that reason; without the skip they fail with a `FormAcceptedError`.
