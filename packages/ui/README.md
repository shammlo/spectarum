# @spectarum/ui

Forms as specs: fields, their constraints, and the cases those constraints imply. This package is
plain data and needs no browser; `@spectarum/playwright` fills and checks the forms.

```sh
pnpm add -D @spectarum/ui
```

## A spec

```ts
// forms/signup.form.ts
import { checkbox, date, email, formSpec, password, radio, text } from "@spectarum/ui";

export const signupForm = formSpec({
  url: "/app/signup",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    birthday: date().max("2010-12-31"),
    plan: radio().options(["Free", "Team"]),
    company: text().required().when({ field: "plan", is: "Team" }),
    terms: checkbox().required(),
  },
  submit: { name: "Create account" },
  success: { url: /\/app\/welcome$/ },
});
```

A spec is checked when it loads: a condition on a field that does not exist, a `min` above its
`max`, an option a field does not have, or a method on the wrong kind of field throws a
`FormSpecError` listing every problem.

## Fields

| Builder                                           | Constraints                                                   |
| ------------------------------------------------- | ------------------------------------------------------------- |
| `text`, `password`, `search`, `textarea`, `phone` | `minLength`, `maxLength`, `pattern`                           |
| `email`, `url`                                    | the same, and their format (`formatMessage` for its text)     |
| `number`                                          | `min`, `max`, `step`                                          |
| `date`, `time`, `datetime`                        | `min`, `max`: `"2024-01-31"`, `"09:00"`, `"2024-01-31T09:00"` |
| `select`, `multiselect`, `radio`                  | `options`, `exclude`                                          |
| `checkbox`, `toggle` (a switch), `color`          |                                                               |
| `file`                                            | `accept`, `maxSize`, `maxFiles`, `multiple`                   |

The builders are also grouped under `field`, for specs that read better with a prefix:

```ts
import { field, formSpec } from "@spectarum/ui";

fields: {
  firstName: field.text({ faker: "person.firstName" }).required().maxLength(50),
  email: field.email({ unique: true }).required().maxLength(254),
},
```

A `phone` field makes 10 digits. To make numbers your app accepts, give it the shape an API schema's
hint takes, so both make the same numbers:

```ts
import { phone as shape } from "@spectarum/data";

const mobile = shape().prefix("75").length(10).unique();
fields: { phoneNumber: phone({ label: "Phone", phone: mobile }) },
```

Every field also has `required(message?)`, `optional()`, `when({ field, is })`, `value(…)`,
`noCases(constraints?)` and `with(options)`. Each constraint takes the error text it should show
as its last argument: `maxLength(50, "Too long")`.

### Options

Every option is optional; the defaults follow the standards (labels, ARIA), so most fields need
none.

```ts
firstName: text({
  label: "First Name",                                     // its accessible name
  locate: { role: "textbox", name: "First Name *" },       // how to find it, replacing the rules
  container: ".v-input",                                   // the element around it and its messages
  error: ".v-messages__message",                           // where its error shows
  message: /Field is required!|validation\./i,             // the error text, for every constraint
  faker: "person.firstName",                               // a seeded faker value
  input: "type",                                           // press each key (masked inputs)
  clear: false,                                            // do not clear it first
  beforeFill: async (field) => { /* … */ },
  afterFill: async (field) => { await field.press("Tab"); },
  timeout: 8000,
  cases: { except: ["maxLength"] },                        // or false, or { only: [...] }
}).required().maxLength(50),
```

| Option                      | What it does                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `label`                     | Its label text (or a RegExp). Defaults to the key in words: `firstName` → "First name"      |
| `locate`                    | How to find it: a CSS selector, a locate, a function, or a list tried in order              |
| `container`                 | The element around the field, where its error is looked for                                 |
| `error`                     | Where its error shows, like `locate`                                                        |
| `message`                   | The error text every constraint should show, unless the constraint gives its own            |
| `value`                     | A fixed value, or a function (sync or async) that makes one                                 |
| `faker`, `unique`           | Text and number fields: a faker generator (loaded for you), or a run-unique value           |
| `fill`                      | Fills the control itself, for widgets nothing standard can fill                             |
| `input`, `clear`            | `"type"` to press each key; `clear: false` to keep what is there                            |
| `beforeFill`, `afterFill`   | Run around filling, e.g. wait for something or press Tab                                    |
| `timeout`                   | Milliseconds to wait for this field                                                         |
| `cases`                     | Which constraints give invalid cases                                                        |
| `property`                  | The resource property it sets, when its key differs: `category` sets `categoryId`           |
| `optionLabel`               | Choice fields: the option's text for a record, `(category) => category.name`                |
| `open`, `listbox`, `option` | Choice fields in kits without ARIA: what to click, the popup, and one option's CSS selector |

A **locate** finds an element the way Playwright does, as data: `{ role, name }`, `{ label }`,
`{ placeholder }`, `{ testId }`, `{ text }`, `{ title }`, `{ altText }`, `{ selector }` or
`{ attribute, value }`, each with `nth`, `exact` and `within`. A function gets the form (a
Playwright locator) and returns the element: `(form) => form.locator(".v-select").nth(1)`.

### Options of selects, radios and multiselects

```ts
role: select().options(["Admin", "Editor", "Viewer"]),        // fixed: one is picked per case
city: select(),                                               // any option the page shows
team: select().exclude(["Archived", /^test/i]),               // any but these
manager: select().options(async ({ api }) => {                // loaded, e.g. from the API
  const { items } = await api.users.list({ query: { role: "manager" } });
  return items.map((user) => user.name);
}),
country: select().options(["Iraq", "Germany"]),
region: select().value(({ values, random }) =>                // depends on an earlier field
  random.pick(values.country === "Iraq" ? ["Baghdad", "Erbil"] : ["Berlin"]),
),
category: select().value({ path: ["Electronics", "Phones", "Android"] }), // nested
```

An option is `"Admin"` (its text), `{ label }`, `{ value }` (its value attribute), `{ index }`,
`{ match: /regex/ }`, or `{ path: [...] }` for nested options: a group, a submenu, a cascader or a
tree, opened level by level. A select with no options picks any option the page offers, so
options the page loads from an API need nothing in the spec.

A multiselect that already holds an option (one the form preselects) keeps it: an option already
chosen is never clicked again, which would remove it.

### Files

```ts
avatar: file().accept(["image/png", "image/jpeg"]).maxSize(2 * 1024 * 1024),
documents: file().accept([".pdf"]).maxFiles(5),
```

To upload a file of your own, give it as the value: a path relative to where the tests run, a
`URL` relative to the spec file, a `File`, or a list of them:

```ts
contract: file({ value: "fixtures/contract.pdf" }),
avatar: file({ value: new URL("./fixtures/avatar.png", import.meta.url) }),
photos: file().multiple().value([makeFile("image"), "fixtures/beach.jpg"]),
```

Without a value, the valid value is a small, real file of an accepted type (one or two for multiple files). Each
constraint is a case: a file of another type, one byte over the size, one file too many. Browsers
do not enforce `accept` when files are set by a test, so the app must check them itself.

## Submit and success

```ts
submit: {
  name: "Add",                             // the button's accessible name
  locate: { role: "button", name: "Add" }, // or any locate, function or list
  press: "Enter",                          // or press a key instead of clicking
  timeout: 3000,
},
success: {
  text: "Added Successfully",
  element: ".v-snack__content, .toast-success, .alert-success",
  url: /\/staff(\?.*)?$/,
  gone: { role: "dialog" },                // the dialog closed
  response: { method: "POST", path: "/api/users", status: 201 },
  check: async (form) => { /* anything else; throw if not accepted */ },
  logic: "and",                            // every sign must show; "or": one is enough
  timeout: 5000,
},
```

Without `submit`, the button with `data-spectarum-submit`, else the form's own submit button. Without
`success`, an element with `data-spectarum-success`.

## Forms in dialogs

A form behind a button, such as an "Add" button that opens a dialog, says what to click. The form is
then the dialog (or the `scope` you give):

```ts
export const staffAddForm = formSpec({
  url: "/app/staff",
  open: { name: "Add staff" }, // or open: { locate: … }
  resource: staff,
  fields: { name: text(), email: email(), roleId: select({ label: "Role" }), password: password() },
  submit: { name: "Save" },
});

// An edit form opened from a data table's row: each case creates the record through the API, finds
// its row by the record's email (searching for it when it is on another page), and clicks Edit there.
export const staffEditForm = formSpec({
  url: "/app/staff",
  open: { name: "Edit", row: "email" },
  resource: staff,
  fields: { name: text(), email: email(), roleId: select({ label: "Role" }) },
  submit: { name: "Save" },
});

// The same, with Edit inside the row's "⋮" menu: the menu's button is clicked first, then its item.
// open: { row: "email", menu: "Actions", name: "Edit" }
```

## Forms bound to a resource

A form that saves a record of an API resource can name it. The spec then takes what its fields do
not say from the body of the resource's `create`, and form suites on Playwright fill it with payloads
built through the API, delete what it creates, and sign in through the API (see
[`@spectarum/playwright`](https://github.com/shammlo/spectarum/blob/main/packages/playwright/README.md#forms-bound-to-a-resource)).

```ts
import { formSpec, number, radio, select, text } from "@spectarum/ui";
import { products } from "../resources/products.ts";

const fields = {
  name: text(),
  sku: text({ label: "SKU" }),
  price: number(),
  stock: number({ label: "Stock (optional)" }),
  category: select({ property: "categoryId", optionLabel: (category) => category.name }),
  status: radio().options(["Draft", "Published"]),
};

export const productForm = formSpec({
  url: "/app/products/new",
  resource: products, // create's body: required, lengths, patterns, bounds
  fields,
  submit: { name: "Save" },
});

// The same fields editing a record: each case creates one through the API and opens it.
export const productEditForm = formSpec({
  url: "/app/products/:id/edit",
  resource: products,
  fields,
  submit: { name: "Save changes" },
});
```

- **From the schema.** A field gets `required` when the schema requires the property and it is not
  nullable, and the schema's `minLength`, `maxLength` and `pattern`, or `minimum`, `maximum` and
  `multipleOf` (whole numbers step by 1). What the field says wins: `optional()`, or its own
  `maxLength(100)`.
- **Dependencies.** A field whose property is in the resource's `dependsOn` picks the record the
  API made for it: by `optionLabel` (the option's text), or else by the record's id as the option's
  value.
- **Property names.** A field's key is the property it sets, unless `property` says otherwise.

## Cases

```ts
formCases(signupForm).map((c) => c.title);
// submits a valid form
// rejects missing email
// rejects email of "not-an-email"
// rejects missing password
// rejects password of 7 characters
// rejects birthday of "2011-01-01"
// rejects missing company      ← sets plan to "Team" first
// rejects unchecked terms
```

One valid case, then one invalid case per constraint written on a field. No constraint, no case:
there are no XSS or SQL strings, and nothing a correct form may accept. Each invalid case expects an
error on its own field, with the text given to the constraint or the field's `message`, or any error
when there is none. The browser's own errors (native validation) are in the browser's language, so
they are checked by validity state, not text: `required` must show `valueMissing`, `minLength`
`tooShort`, and so on. Write a message only for text your app shows itself.

Choose the cases with `fields` and `except`, leave out the valid one with `valid: false` (or every
derived case with `generated: false`), and add your own after the derived ones:

```ts
formCases(productForm, {
  except: ["stock"],
  cases: [
    // Without error, the form must accept the values.
    { title: "accepts a price of 0", set: { price: 0 } },
    {
      title: "rejects a taken SKU",
      set: { sku: "TAKEN-1" },
      error: { field: "sku", message: /taken/ },
    },
    { title: "needs a company on the Team plan", error: "company" }, // plan is set to "Team" for it
  ],
});
```

Runners turn cases into tests: [`formSuite`](https://github.com/shammlo/spectarum/blob/main/packages/playwright/README.md#a-suite-per-form) on Playwright.

## Data tables and detail pages

A data table page is described by its columns; what it can search, filter, sort and page comes from
the resource's `table`, so the page is held to the API's promises:

```ts
import { detailSpec, select, tableSpec } from "@spectarum/ui";

export const staffTable = tableSpec({
  url: "/app/staff",
  resource: staff, // its table: search ["name", "email"], filters, ordering, pagination
  row: "email", // the field whose value finds a record's row
  columns: {
    name: "Name", // by header; the cell shows the record's value
    email: "Email",
    status: { label: "Status", text: (row) => (row.status === "active" ? "Active" : "Suspended") },
    roleId: {
      label: "Role",
      text: async (row, { retrieve }) => (await retrieve(roles, row.roleId)).name,
    },
  },
  filters: {
    status: select({ label: "Status" }),
    roleId: select({ label: "Role", optionLabel: (r) => r.name }),
  },
  detail: "/app/staff/:id", // a row's link opens it
  delete: { success: { text: "Staff member deleted." } }, // Delete in a row, then a confirm dialog
  // rowMenu: "Actions", // when row actions sit in a menu: opened first, its items found anywhere
  // empty: "No results", // what shows when no row matches: a case searches for what no record has
  // One "Filters" dialog for every filter: pick the field (and operator), give the value, apply.
  // Each of `filters` is then the value's control in the dialog.
  // filterDialog: { open: "Filters", field: select({ label: "Field" }),
  //   operator: { field: select({ label: "Operator" }), option: "equals" } },
  permissions: { "Add staff": "staff.add", Edit: "staff.change", Delete: "staff.delete" },
  denied: { text: /do not have permission/ }, // what a user without the table's permission sees
});

export const staffDetail = detailSpec({
  url: "/app/staff/:id",
  resource: staff,
  values: { name: "Name", email: "Email", role: { label: "Role", text: (m) => m.role.name } },
  // A value shown without a label, such as the name as the page's heading:
  // values: { name: { locate: { role: "heading" } }, … }
});
```

| Option       | Default                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| `locate`     | The page's table: `role="table"`, then `role="grid"`                                                            |
| `search`     | The page's `role="searchbox"`; `false` when it has none                                                         |
| `sort`       | Every ordering field of the resource's `table` that is a column; its header (or the button in it) is clicked    |
| `pagination` | Buttons named "Next" and "Previous", when the `table` has pages                                                 |
| `delete`     | A "Delete" button in the row, then an alert dialog with "Delete" and "Cancel"; `confirm: false` deletes at once |
| `denied`     | An element with `role="alert"`; or `text`, `element`, `url`                                                     |

A table can state more of what it does, and each adds a case:

```ts
tableSpec({
  // …
  columnToggle: "Columns", // the button that opens the menu of columns to show
  export: "Export", // the button that downloads the rows as CSV
  bulk: { action: "Delete selected" }, // rows' checkboxes, then one button (and a confirm dialog)
  summary: /(\d+) results?/, // the text that counts the rows, the number in a group
  keepsState: true, // the search survives a reload (kept in the URL or storage)
});
```

`bulk` takes `select` (a row's checkbox, by default the checkbox in the row) and `confirm` (as
`delete` does; `false` when the button deletes at once). A spec that cannot hold one of these,
such as `keepsState` without a search box, is an error that says why.

A detail page's value is found under its label: a `dt` and its `dd`, a `th` and its `td`, or an
element with `data-spectarum-value="<field>"`. Runners turn both into tests:
[`tableSuite` and `detailSuite`](https://github.com/shammlo/spectarum/blob/main/packages/playwright/README.md#data-tables-and-detail-pages).

## Pages that load late

Spectarum waits for each thing it acts on, up to its `timeout`. For a page that renders late (an app's
first load, a table filled after a request), say what shows once it has loaded: `ready`, on a form,
table or detail spec. It is waited for after the page opens and before anything else. On a table or
detail page, a refused user's refusal counts as ready too.

`readyResponse` waits for a request the page sends as it loads instead, or as well: its path
(`"/users"`) or `{ method, path }`, any status. It is watched from before the page opens, so a
request sent at once is not missed.

```ts
tableSpec({ url: "/users", resource: users, ready: "table tbody tr" /* … */ });
formSpec({ url: "/users/new", ready: { role: "heading", name: "Add user" } /* … */ });
```

## Finding fields and errors

Pages need no special markup, but a few attributes make tests independent of labels:

| Attribute                     | On                                     |
| ----------------------------- | -------------------------------------- |
| `data-spectarum-field="name"` | the control (or a radio group)         |
| `data-spectarum-error="name"` | the element that shows its error       |
| `data-spectarum-submit`       | the submit button                      |
| `data-spectarum-success`      | what appears when the form is accepted |

Without them a field is found by its label, then by its role and accessible name; its error is read
from `aria-invalid` with `aria-errormessage` or `aria-describedby`, then from the control's native
validity. Errors are only ever read from the field under test, or inside its `container`.
`fieldStrategies`, `errorStrategies` and `submitStrategies` return these rules as data, in order.
