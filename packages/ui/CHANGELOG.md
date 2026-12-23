# @spectarum/ui

## 0.3.0

### Minor Changes

- `boundaries: true` on `crudSuite` and `formSuite` checks that a value exactly at each limit is accepted:
  a name of 100 characters, a price of 0. The API must also store it whole, and a form's input must be
  long enough to type it. See
  [Values at the limit](https://spectarum.shamlo.dev/guides/invalid-cases#values-at-the-limit).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.2.0
  - @spectarum/data@0.1.1

## 0.2.0

### Minor Changes

- Text fields take `notBlank()`, which adds "rejects blank name": a value of spaces only, which browsers let through `required`. `matches("password")` makes a field equal another (a password's confirmation): the valid fill copies that field, and "rejects confirm that does not match password" changes one character. `when` also takes `not`, `in`, `filled` and `empty`, besides `is`. See [Blank values and matching fields](https://spectarum.shamlo.dev/web/forms#blank-values-and-matching-fields) and [Conditional fields](https://spectarum.shamlo.dev/web/forms#conditional-fields).
- Forms inside an iframe. A form spec's `frame` names the iframe, with a CSS selector (`"iframe[name=payment]"`) or a locate (`{ title: "Secure payment" }`), and the fields, their errors, the submit button and the lists a select opens are looked for inside it. Success shows inside the frame or on the page around it. A frame that never loads fails as one, naming it. See [Forms in an iframe](https://spectarum.shamlo.dev/web/selects-files-dialogs#forms-in-an-iframe), and the [React example](https://spectarum.shamlo.dev/web/react-example#a-form-inside-an-iframe) for one in a real app.

## 0.1.0

### Minor Changes

- First release. Forms as specs: fields, their constraints, and the cases those constraints imply,
  for any UI library. A spec bound to a resource takes its constraints from the resource's schema.
  Forms can open from a button, as in a dialog, or from a data table's row. `tableSpec` describes a
  data table page (search, filters, sort and pages from the resource's `table`), and `detailSpec` a
  record's detail page: row actions in a menu (`rowMenu`), one dialog that builds every filter
  (`filterDialog`), and values shown without a label (`locate`). A form opened from a row can open from an
  item of the row's menu (`open.menu`). A phone field takes the same `phone()` shape a schema does. Form, table and detail specs can say what shows once the page has loaded (`ready`). A custom fill sees every field's
  value, to set several at once. Field builders are also grouped under `field`, and faker is loaded on its own
  for fields that name a generator. Specs can wait for a request the page loads with (`readyResponse`), and a table spec can name its empty state (`empty`). Table specs state `columnToggle`, `export`, `bulk`, `summary` and `keepsState`.
  A field's `faker` hint is typed with faker's generator names, as `zod` from `@spectarum/data/zod` types it: a misspelled generator is a type error.
  A table spec can test a page built on the resource's `list` (`from: "list"`), and uses the list on its own when the resource has no table.
  A table spec tests paging whatever style the resource states (`true`, `"page"`, `"offset"`, `"cursor"` or its options); before, only `true` added the case.
  A field's `property` can be a dotted path into the body (`shippingAddress.city`, `items.0.quantity`), with its rules from the nested schema. A choice field can name the `resource` its id points to. A form spec can send a resource's `action` instead of a create or update. A table spec takes `ranges`, the two controls of each range filter. A multiselect is also found as a group, so a fieldset of checkboxes is found by its legend. See [Forms](https://spectarum.shamlo.dev/web/forms) and [Tables and detail pages](https://spectarum.shamlo.dev/web/tables-and-detail-pages).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.1.0
  - @spectarum/data@0.1.0
