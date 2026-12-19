import type { Resource } from "@spectarum/core";
import { type Field, isField } from "./fields.js";
import { type Locate, type LocateFn, toLocates, type Where } from "./locator.js";
import {
  FormSpecError,
  responseOf,
  type SuccessDef,
  type SuccessSpec,
  successDefOf,
} from "./spec.js";
import type { ResponseSpec } from "./spec-types.js";

/** A record as the API returns it: a data table's row, or a detail page's record. */
export type RecordValues = Readonly<Record<string, unknown>>;

/**
 * The text a page shows for a record's value, when it is not the value itself: a status shown as
 * "Active", a role shown by its name. Gets the record, and returns the text (or a pattern).
 */
export type ShownAs = (
  record: RecordValues,
  context: ShownContext,
) => string | RegExp | Promise<string | RegExp>;

/** What a `text` function can use: reading a related record, e.g. a role's name by its id. */
export interface ShownContext {
  /** Reads a record of `resource` by its id, through the API. */
  retrieve(resource: Resource, id: string | number): Promise<RecordValues>;
}

/** A column of a data table, by its header, or a detail page's value, by its label. */
export interface ValueSpec {
  /** The column's header, or the value's label (`dt`, `th`, a label): `"Name"`. */
  readonly label: string | RegExp;
  /** The text shown for the record, when it is not its value: `(row) => row.status === "active" ? "Active" : "Suspended"`. */
  readonly text?: ShownAs;
}

/**
 * A detail page's value: under its label, or, when the page shows it without one (a heading, a
 * card's title), where it is.
 *
 * @example
 * { name: { locate: { role: "heading" } }, code: { locate: "[data-qa=code]" }, email: "Email" }
 */
export interface DetailValueSpec {
  /** The value's label (`dt`, `th`): `"Email"`. Leave it out when `locate` finds the value. */
  readonly label?: string | RegExp;
  /** The element whose text is the value, for values shown without a label. */
  readonly locate?: Where;
  /** The text shown for the record, when it is not its value. */
  readonly text?: ShownAs;
}

/** A detail value with its `locate` read into a list. */
export interface DetailValueDef extends ColumnDef {
  /** Where the value is, as a list tried in order. */
  readonly locate?: readonly (Locate | LocateFn)[];
}

/** A row action that deletes its record, after a confirm dialog. */
export interface DeleteSpec {
  /** The button in the row. Defaults to the button named "Delete". */
  readonly name?: string | RegExp;
  /** The Delete button in the row, replacing the default one named "Delete". */
  readonly locate?: Where;
  /**
   * The dialog that asks first, and its buttons. Defaults to an alert dialog (or dialog) with a
   * "Delete" button and a "Cancel" button. `false`: the row's button deletes at once.
   */
  readonly confirm?:
    | false
    | {
        readonly within?: Where;
        readonly confirm?: string | RegExp;
        readonly cancel?: string | RegExp;
      };
  /** How the page shows it worked, besides the row going away: a toast, a message. */
  readonly success?: SuccessSpec;
}

/** Signs that the page refused a user, e.g. without the permission to view it. */
export interface DeniedSpec {
  /** Text the page shows: `/do not have permission/i`. */
  readonly text?: string | RegExp;
  /** An element that shows. Defaults to `role="alert"`. */
  readonly element?: Where;
  /** Where the page sends the user: `/\/app\/login/`. */
  readonly url?: string | RegExp;
}

/**
 * One dialog that builds every filter: open it, pick the filter (and an operator), give the
 * value, apply. Each of the table's `filters` is then the value's control in the dialog.
 *
 * @example
 * filterDialog: {
 *   open: "Filters",
 *   field: select({ label: "Field" }),
 *   operator: { field: select({ label: "Operator" }), option: "equals" },
 * }
 */
export interface FilterDialogSpec {
  /** The button that opens it: `"Filters"`. */
  readonly open: string | RegExp;
  /** The control that picks which filter. */
  readonly field: Field;
  /** The option that picks each filter, by its key. Defaults to its column's label, else the key. */
  readonly names?: Readonly<Record<string, string>>;
  /** The operator, when the dialog asks for one: its control, and the option to pick (per key or for all). */
  readonly operator?: {
    readonly field: Field;
    readonly option: string | Readonly<Record<string, string>>;
  };
  /** The button that applies the filter. Defaults to "Apply". */
  readonly apply?: string | RegExp;
  /** The dialog, when it is not the page's dialog. */
  readonly scope?: string | Locate;
}

/** What `tableSpec` takes: a data table page, and how it shows what its resource's `table` can do. */
export interface TableSpecInput {
  /** Names the table in test titles. Defaults to the resource's: "staff table". */
  readonly name?: string;
  /** Where the page is, relative to `baseURL`. */
  readonly url: string;
  /**
   * The API resource behind the table. Its `table` says what to test (search fields, filters,
   * ordering, pages) and its `permission` who may see the page; records are created through it.
   */
  readonly resource: Resource;
  /**
   * Which of the resource's operations the page shows: its `table`, or its `list` for a page built
   * on the lighter list. That operation says what to test and who may see the page. Defaults to the
   * `table`, or to the `list` when the resource has no table.
   */
  readonly from?: "table" | "list";
  /** The table, when the page has more than one. Defaults to the page's table (`role="table"` or `"grid"`). */
  readonly locate?: Where;
  /**
   * The columns to check, by the row field they show: `{ name: "Name", email: "Email" }`, or
   * `{ status: { label: "Status", text: (row) => … } }` when the text is not the value.
   */
  readonly columns: Readonly<Record<string, string | RegExp | ValueSpec>>;
  /**
   * The record field whose value finds a record's row (it must be unique). Defaults to the first
   * of the resource's search fields.
   */
  readonly row?: string;
  /** The search box. Defaults to the page's `role="searchbox"`. `false`: the page has none. */
  readonly search?: Where | false;
  /**
   * What the table shows when no row matches: `"No results"`, `/no data/i`. Checked by searching
   * for a value no record has, when the table can be searched.
   */
  readonly empty?: string | RegExp;
  /**
   * A control per filter of the resource's `table`, as form fields: `{ status: select({ label: "Status" }) }`.
   * Each option is picked by the record's value (`{ value }`), or by `optionLabel` for a related record.
   */
  readonly filters?: Readonly<Record<string, Field>>;
  /** When one dialog builds every filter (field, operator, value, Apply): how to drive it. */
  readonly filterDialog?: FilterDialogSpec;
  /**
   * The two controls of each range filter of the resource's `table` (a `range` or `date-range`
   * filter): `{ createdAt: { from: date({ label: "From" }), to: date({ label: "To" }) } }`. Both
   * get the record's own value (a date field gets its day), so its row must show.
   */
  readonly ranges?: Readonly<Record<string, RangeSpec>>;
  /**
   * Sorting by clicking a column's header. Defaults to every ordering field of the resource's
   * `table` that is a column. `false`: the page cannot sort.
   */
  readonly sort?: false | readonly string[];
  /** The buttons that move between pages. Defaults to "Next" and "Previous". `false`: no pages. */
  readonly pagination?:
    | false
    | { readonly next?: string | RegExp | Where; readonly previous?: string | RegExp | Where };
  /** A row's link opens the record's detail page: its url, with `:id`. */
  readonly detail?: string;
  /**
   * The row's button that opens its actions menu, when row actions sit in one: `"Actions"`, or a
   * locate. Delete, and the row actions named in `permissions`, are then looked for in the menu
   * it opens (a `menuitem`, else a button), wherever the page renders it.
   */
  readonly rowMenu?: string | RegExp | Where;
  /** Deleting from a row, with a confirm dialog. */
  readonly delete?: DeleteSpec;
  /**
   * What each button or link needs, by its accessible name: `{ "Add staff": "staff.add", Delete: "staff.delete" }`.
   * A user without the permission must not see it; buttons inside rows are looked for in a record's row.
   */
  readonly permissions?: Readonly<Record<string, string | readonly string[]>>;
  /** How the page refuses a user without the table's `permission`. Defaults to `role="alert"`. */
  readonly denied?: DeniedSpec;
  /**
   * What shows once the page has loaded, waited for (or the refusal, for a refused user) after opening it and before anything else:
   * `"table tbody tr"`, `{ role: "heading", name: "Users" }`. For pages that render late.
   */
  readonly ready?: Where;
  /**
   * A request the page sends as it loads, waited for (any status) after opening it and before
   * anything else: its path, `"/users"`, or `{ method: "GET", path: /\/users\?/ }`. With `ready`,
   * both are waited for.
   */
  readonly readyResponse?: string | ResponseSpec;
  /** How long to wait for rows and controls, in milliseconds. */
  readonly timeout?: number;
  /**
   * The button that opens the menu of columns to show: `"Columns"`. Adds "hides and shows a
   * column": the last column's checkbox, by its label, hides its header and shows it again.
   */
  readonly columnToggle?: string | RegExp | Where;
  /**
   * The button that downloads the rows as CSV: `"Export"`. Adds "exports the rows as CSV": the
   * file is a `.csv` whose header names the columns and which holds a record of the case's own.
   */
  readonly export?: string | RegExp | Where;
  /** Selecting rows and acting on them at once. Adds "deletes selected records in bulk". */
  readonly bulk?: BulkSpec;
  /**
   * The text that counts the rows, with the number in a group: `/(\d+) results?/`. Adds
   * "counts the rows it shows": after a search for one record, it says 1.
   */
  readonly summary?: RegExp;
  /**
   * The search is kept in the URL (or storage), so a reload shows the same rows. Adds "keeps its
   * search after a reload".
   */
  readonly keepsState?: boolean;
}

/** A range filter's two controls: the lower bound and the upper one. */
export interface RangeSpec {
  /** The control for the lower bound: `date({ label: "From" })`, `number({ label: "Min price" })`. */
  readonly from: Field;
  /** The control for the upper bound. */
  readonly to: Field;
}

/** A range spec with the record field it narrows. */
export interface RangeDef extends RangeSpec {
  /** The record field the filter narrows: `createdAt`. */
  readonly field: string;
}

/** A range filter's two controls: the lower bound and the upper one. */
export interface RangeSpec {
  /** The control for the lower bound: `date({ label: "From" })`, `number({ label: "Min price" })`. */
  readonly from: Field;
  /** The control for the upper bound. */
  readonly to: Field;
}

/** A range spec with the record field it narrows. */
export interface RangeDef extends RangeSpec {
  /** The record field the filter narrows: `createdAt`. */
  readonly field: string;
}

/** Selecting rows and deleting them with one button. */
export interface BulkSpec {
  /** The button that acts on the selected rows: `"Delete selected"`. */
  readonly action: string | RegExp | Where;
  /** A row's checkbox. Defaults to the checkbox in the row. */
  readonly select?: Where;
  /**
   * The dialog that asks first, and its button. Defaults to an alert dialog (or dialog) with a
   * "Delete" button. `false`: the action deletes at once.
   */
  readonly confirm?:
    | false
    | {
        readonly within?: Where;
        readonly confirm?: string | RegExp;
        readonly cancel?: string | RegExp;
      };
}

/** A bulk spec with its elements read into lists. */
export interface BulkDef {
  /** The button that acts on the selected rows. */
  readonly action: readonly (Locate | LocateFn)[];
  /** A row's checkbox. */
  readonly select?: readonly (Locate | LocateFn)[];
  /** The dialog that asks first, or `false` when the action deletes at once. */
  readonly confirm: DeleteDef["confirm"];
}

/** A column (or a detail page's value), read from its spec. */
export interface ColumnDef {
  /** The record field it shows. */
  readonly key: string;
  /** Its header, or its label on a detail page. */
  readonly label: string | RegExp;
  /** The text shown for the record, when it is not its value. */
  readonly text?: ShownAs;
}

/** A delete spec with its elements read into lists and its defaults filled. */
export interface DeleteDef {
  /** The Delete button in the row. */
  readonly locate: readonly (Locate | LocateFn)[];
  /** The dialog that asks first and its buttons, or `false` when Delete acts at once. */
  readonly confirm:
    | false
    | {
        readonly within: readonly (Locate | LocateFn)[];
        readonly confirm: string | RegExp;
        readonly cancel: string | RegExp;
      };
  /** How the page shows it worked, besides the row going away. */
  readonly success?: SuccessDef;
}

/** A denied spec with its element read into a list and its default filled. */
export interface DeniedDef {
  /** Text the page shows a refused user. */
  readonly text?: string | RegExp;
  /** An element that shows; `role="alert"` by default. */
  readonly element: readonly (Locate | LocateFn)[];
  /** Where the page sends a refused user. */
  readonly url?: string | RegExp;
}

/** A data table page as data: what `tableSuite` derives cases from. */
export interface TableSpec {
  /** Marks a table spec. */
  readonly kind: "spectarum.table";
  /** Names the table in test titles: "staff table". */
  readonly name: string;
  /** Where the page is, relative to `baseURL`. */
  readonly url: string;
  /** The API resource behind the table. */
  readonly resource: Resource;
  /** The resource's operation the page shows: its `table` or its `list`. */
  readonly from: "table" | "list";
  /** The table, as a list tried in order. */
  readonly locate: readonly (Locate | LocateFn)[];
  /** The columns to check, in order. */
  readonly columns: readonly ColumnDef[];
  /** The record field whose value finds a record's row. */
  readonly row: string;
  /** The search box, or `false` when the page has none. */
  readonly search: readonly (Locate | LocateFn)[] | false;
  /** The fields the resource's `table` (or `list`) searches: a case per field. */
  readonly searchFields: readonly string[];
  /** What the table shows when no row matches. */
  readonly empty?: string | RegExp;
  /** A control per filter of the resource's `table` (or `list`). */
  readonly filters: Readonly<Record<string, Field>>;
  /** How to drive one dialog that builds every filter. */
  readonly filterDialog?: FilterDialogSpec;
  /** The two controls of each range filter, with the record field each one narrows. */
  readonly ranges: Readonly<Record<string, RangeDef>>;
  /** The fields sorted by clicking their column's header. */
  readonly sort: readonly string[];
  /** The buttons that move between pages, or `false` when there are none. */
  readonly pagination:
    | false
    | {
        readonly next: readonly (Locate | LocateFn)[];
        readonly previous: readonly (Locate | LocateFn)[];
      };
  /** The record's detail page a row's link opens, with `:id`. */
  readonly detail?: string;
  /** The row button that opens the row's actions menu. */
  readonly rowMenu?: readonly (Locate | LocateFn)[];
  /** Deleting from a row, with a confirm dialog. */
  readonly delete?: DeleteDef;
  /** What each button needs, by its accessible name. */
  readonly permissions: Readonly<Record<string, readonly string[]>>;
  /** What a user needs to see the page: the `permission` of the resource's `table` (or `list`). */
  readonly viewPermission: readonly string[];
  /** How the page refuses a user without `viewPermission`. */
  readonly denied: DeniedDef;
  /** What shows once the page has loaded. */
  readonly ready?: readonly (Locate | LocateFn)[];
  /** A request the page sends as it loads, waited for. */
  readonly readyResponse?: ResponseSpec;
  /** How long to wait for rows and controls, in milliseconds. */
  readonly timeout?: number;
  /** The button that opens the menu of columns to show. */
  readonly columnToggle?: readonly (Locate | LocateFn)[];
  /** The button that downloads the rows as CSV. */
  readonly export?: readonly (Locate | LocateFn)[];
  /** Selecting rows and deleting them with one button. */
  readonly bulk?: BulkDef;
  /** The text that counts the rows, with the number in a group. */
  readonly summary?: RegExp;
  /** The search is kept across a reload. */
  readonly keepsState: boolean;
}

/**
 * A data table page: its columns, search box, filters, sort headers, pages, row actions and who
 * may see what. What the table can do comes from the resource's `table`, so the page is tested
 * against the same promises as the API.
 *
 * @example
 * export const staffTable = tableSpec({
 *   url: "/app/staff",
 *   resource: staff,
 *   columns: { name: "Name", email: "Email", status: { label: "Status", text: (row) => capital(row.status) } },
 *   filters: { status: select({ label: "Status" }), roleId: select({ label: "Role" }) },
 *   detail: "/app/staff/:id",
 *   delete: { success: { text: "Staff member deleted." } },
 *   permissions: { "Add staff": "staff.add", Edit: "staff.change", Delete: "staff.delete" },
 * });
 */
export function tableSpec(input: TableSpecInput): TableSpec {
  const name = input?.name ?? `${nameOf(input?.resource)} table`;
  const problems: string[] = [];
  const resource = input?.resource;
  const from =
    input?.from ?? (resource?.operations?.table || !resource?.operations?.list ? "table" : "list");
  if (from !== "table" && from !== "list") {
    throw new FormSpecError(name, [`from: "table" or "list", got ${JSON.stringify(from)}.`]);
  }
  const table = resource?.operations?.[from];
  if (!table) {
    throw new FormSpecError(name, [
      input?.from === undefined
        ? "resource: a table spec needs a resource with a `table` (or a `list`): what the page can do."
        : `from: the resource has no \`${from}\`.`,
    ]);
  }
  const features = table.options;
  if (typeof input.url !== "string" || input.url === "") problems.push("url: where the page is.");
  const columns = Object.entries(input.columns ?? {}).map(([key, value]) =>
    typeof value === "string" || value instanceof RegExp
      ? { key, label: value }
      : { key, label: value.label, ...(value.text && { text: value.text }) },
  );
  if (columns.length === 0) problems.push('columns: name at least one: { name: "Name" }.');
  const searchFields = features.search ?? [];
  const row = input.row ?? searchFields[0];
  if (row === undefined) {
    problems.push(
      'row: the record field whose value finds its row (unique, e.g. "email"); the resource\'s table has no search field to default to.',
    );
  }
  const filters: Record<string, Field> = {};
  const known = Object.keys(features.filters ?? {});
  for (const [key, field] of Object.entries(input.filters ?? {})) {
    if (!known.includes(key)) {
      problems.push(
        `filters.${key}: the resource's ${from} has no such filter (filters: ${known.join(", ") || "none"}).`,
      );
    } else if (!isField(field)) {
      problems.push(`filters.${key}: expected a field such as select(), got ${typeof field}.`);
    } else {
      filters[key] = field;
    }
  }
  const ranges: Record<string, RangeDef> = {};
  for (const [key, range] of Object.entries(input.ranges ?? {})) {
    const filter = (features.filters as Record<string, unknown> | undefined)?.[key];
    const kind = typeof filter === "string" ? filter : (filter as { kind?: string })?.kind;
    if (filter === undefined) {
      problems.push(
        `ranges.${key}: the resource's ${from} has no such filter (filters: ${known.join(", ") || "none"}).`,
      );
    } else if (kind !== "range" && kind !== "date-range") {
      problems.push(`ranges.${key}: the resource's filter is "${kind}", not a range.`);
    } else if (!isField(range?.from) || !isField(range?.to)) {
      problems.push(
        `ranges.${key}: expected { from, to }, two fields such as date({ label: "From" }).`,
      );
    } else {
      const field = (typeof filter === "object" && (filter as { field?: string }).field) || key;
      ranges[key] = Object.freeze({ from: range.from, to: range.to, field });
    }
  }
  const dialog = input.filterDialog;
  if (dialog !== undefined) {
    if (!isField(dialog.field))
      problems.push("filterDialog.field: expected a field such as select().");
    if (dialog.operator !== undefined && !isField(dialog.operator.field)) {
      problems.push("filterDialog.operator.field: expected a field such as select().");
    }
    for (const key of Object.keys(dialog.names ?? {})) {
      if (!(key in filters))
        problems.push(`filterDialog.names.${key}: no such filter in \`filters\`.`);
    }
  }
  const ordering = features.ordering ?? [];
  const sort =
    input.sort === false
      ? []
      : (input.sort ?? ordering.filter((field) => columns.some((c) => c.key === field)));
  for (const field of sort) {
    if (!ordering.includes(field)) {
      problems.push(
        `sort: the resource's ${from} cannot order by ${field} (ordering: ${ordering.join(", ") || "none"}).`,
      );
    } else if (!columns.some((c) => c.key === field)) {
      problems.push(`sort: ${field} is not a column; its header is what is clicked.`);
    }
  }
  if (input.detail !== undefined && !input.detail.includes(":id")) {
    problems.push('detail: the detail page\'s url, with :id: "/app/staff/:id".');
  }
  const pagination =
    // Any paging the API states (`true`, a style or its options): the page's buttons are the same.
    input.pagination === false || features.pagination === undefined || features.pagination === false
      ? false
      : {
          next: buttons(input.pagination?.next ?? "Next", "pagination.next"),
          previous: buttons(input.pagination?.previous ?? "Previous", "pagination.previous"),
        };
  const permissions: Record<string, readonly string[]> = {};
  for (const [label, needs] of Object.entries(input.permissions ?? {})) {
    permissions[label] = typeof needs === "string" ? [needs] : [...needs];
  }
  const rowMenu = input.rowMenu === undefined ? undefined : buttons(input.rowMenu, "rowMenu");
  const del = attempt(problems, () => deleteDef(input.delete, rowMenu !== undefined));
  const columnToggle = attempt(problems, () =>
    input.columnToggle === undefined ? undefined : buttons(input.columnToggle, "columnToggle"),
  );
  if (input.columnToggle !== undefined && columns.length < 2) {
    problems.push("columnToggle: hiding a column needs at least two columns.");
  }
  const download = attempt(problems, () =>
    input.export === undefined ? undefined : buttons(input.export, "export"),
  );
  const bulk = attempt(problems, () => bulkDef(input.bulk));
  if (input.summary !== undefined && !countsRows(input.summary)) {
    problems.push("summary: a pattern with the row count in a group, such as /(\\d+) results?/.");
  }
  if (input.keepsState !== undefined && typeof input.keepsState !== "boolean") {
    problems.push("keepsState: true or false.");
  }
  const searchable = input.search !== false && searchFields.length > 0;
  if (input.keepsState && !searchable) {
    problems.push("keepsState: the search is what is checked, and the table has none.");
  }
  if (input.summary !== undefined && !searchable && pagination !== false) {
    problems.push(
      "summary: with pages and no search, the rows a page shows are not all there are; give the table a search.",
    );
  }
  if (problems.length > 0) throw new FormSpecError(name, problems);
  return Object.freeze({
    kind: "spectarum.table" as const,
    name,
    url: input.url,
    resource,
    from,
    locate: input.locate
      ? toLocates(input.locate, "locate")
      : Object.freeze([{ role: "table" }, { role: "grid" }] as Locate[]),
    columns: Object.freeze(columns),
    row: row as string,
    search:
      input.search === false ? false : toLocates(input.search ?? { role: "searchbox" }, "search"),
    searchFields: Object.freeze([...searchFields]),
    ...(input.empty !== undefined && { empty: input.empty }),
    filters: Object.freeze(filters),
    ranges: Object.freeze(ranges),
    ...(dialog !== undefined && { filterDialog: dialog }),
    sort: Object.freeze([...sort]),
    pagination,
    ...(input.detail !== undefined && { detail: input.detail }),
    ...(rowMenu !== undefined && { rowMenu }),
    ...(del !== undefined && { delete: del }),
    permissions: Object.freeze(permissions),
    viewPermission: Object.freeze([...(table.permission ?? [])]),
    denied: deniedDef(input.denied),
    ...(input.ready !== undefined && { ready: toLocates(input.ready, "ready") }),
    ...(input.readyResponse !== undefined && { readyResponse: responseOf(input.readyResponse) }),
    ...(input.timeout !== undefined && { timeout: input.timeout }),
    ...(columnToggle !== undefined && { columnToggle }),
    ...(download !== undefined && { export: download }),
    ...(bulk !== undefined && { bulk }),
    ...(input.summary !== undefined && { summary: input.summary }),
    keepsState: input.keepsState === true,
  });
}

/** Whether a pattern has a group for the count: `/(\d+) results?/`. */
function countsRows(pattern: unknown): boolean {
  return pattern instanceof RegExp && (new RegExp(`${pattern.source}|`).exec("")?.length ?? 0) > 1;
}

function bulkDef(spec: BulkSpec | undefined): BulkDef | undefined {
  if (spec === undefined) return undefined;
  if (typeof spec !== "object" || spec === null || spec.action === undefined) {
    throw new TypeError(
      'bulk.action: the button that acts on the selected rows, e.g. "Delete selected".',
    );
  }
  return Object.freeze({
    action: buttons(spec.action, "bulk.action"),
    ...(spec.select !== undefined && { select: toLocates(spec.select, "bulk.select") }),
    confirm: confirmDef(spec.confirm, "bulk.confirm"),
  });
}

/** What `detailSpec` takes: a record's detail page and the values it shows. */
export interface DetailSpecInput {
  /** Names the page in test titles. Defaults to the resource's: "staff detail page". */
  readonly name?: string;
  /** The page of one record, with `:id`: `"/app/staff/:id"`. */
  readonly url: string;
  /** The resource the record is created through, and read back from (`retrieve`). */
  readonly resource: Resource;
  /**
   * The values to check, by record field: `{ name: "Name", email: "Email" }`, or
   * `{ role: { label: "Role", text: (member) => member.role.name } }`. A value shown without a
   * label: `{ name: { locate: { role: "heading" } } }`.
   */
  readonly values: Readonly<Record<string, string | RegExp | DetailValueSpec>>;
  /** How the page refuses a user without `retrieve`'s permission. Defaults to `role="alert"`. */
  readonly denied?: DeniedSpec;
  /**
   * What shows once the page has loaded, waited for (or the refusal, for a refused user) after opening it and before anything else:
   * `"table tbody tr"`, `{ role: "heading", name: "Users" }`. For pages that render late.
   */
  readonly ready?: Where;
  /**
   * A request the page sends as it loads, waited for (any status) after opening it and before
   * anything else: its path, `"/users"`, or `{ method: "GET", path: /\/users\?/ }`. With `ready`,
   * both are waited for.
   */
  readonly readyResponse?: string | ResponseSpec;
  /** How long to wait for each value, in milliseconds. */
  readonly timeout?: number;
}

/** A detail page as data: what `detailSuite` checks. */
export interface DetailSpec {
  /** Marks a detail spec. */
  readonly kind: "spectarum.detail";
  /** Names the page in test titles: "staff detail page". */
  readonly name: string;
  /** The page of one record, with `:id`. */
  readonly url: string;
  /** The resource the record is created through and read back from. */
  readonly resource: Resource;
  /** The values to check, in order. */
  readonly values: readonly DetailValueDef[];
  /** What a user needs to see the page: the resource's `retrieve` permission. */
  readonly viewPermission: readonly string[];
  /** How the page refuses a user without `viewPermission`. */
  readonly denied: DeniedDef;
  /** What shows once the page has loaded. */
  readonly ready?: readonly (Locate | LocateFn)[];
  /** A request the page sends as it loads, waited for. */
  readonly readyResponse?: ResponseSpec;
  /** How long to wait for each value, in milliseconds. */
  readonly timeout?: number;
}

/**
 * A record's detail page: each value under its label (`dt`/`dd`, a table's `th`/`td`, an
 * element labelled by it, or `data-spectarum-value`).
 *
 * @example
 * export const staffDetail = detailSpec({
 *   url: "/app/staff/:id",
 *   resource: staff,
 *   values: { name: "Name", email: "Email", role: { label: "Role", text: (m) => m.role.name } },
 * });
 */
export function detailSpec(input: DetailSpecInput): DetailSpec {
  const name = input?.name ?? `${nameOf(input?.resource)} detail page`;
  const problems: string[] = [];
  const retrieve = input?.resource?.operations?.retrieve;
  if (!retrieve) problems.push("resource: a detail page needs a resource with `retrieve`.");
  if (typeof input?.url !== "string" || !input.url.includes(":id")) {
    problems.push('url: the page of one record, with :id: "/app/staff/:id".');
  }
  const values: DetailValueDef[] = Object.entries(input?.values ?? {}).map(([key, value]) => {
    if (typeof value === "string" || value instanceof RegExp) return { key, label: value };
    if (value.label === undefined && value.locate === undefined) {
      problems.push(
        `values.${key}: give its \`label\`, or \`locate\` for a value shown without one.`,
      );
    }
    return {
      key,
      // Names the value in messages when it has no label.
      label: value.label ?? key,
      ...(value.locate !== undefined && {
        locate: toLocates(value.locate, `values.${key}.locate`),
      }),
      ...(value.text && { text: value.text }),
    };
  });
  if (values.length === 0) problems.push('values: name at least one: { name: "Name" }.');
  if (problems.length > 0) throw new FormSpecError(name, problems);
  return Object.freeze({
    kind: "spectarum.detail" as const,
    name,
    url: input.url,
    resource: input.resource,
    values: Object.freeze(values),
    viewPermission: Object.freeze([...(retrieve?.permission ?? [])]),
    denied: deniedDef(input.denied),
    ...(input.ready !== undefined && { ready: toLocates(input.ready, "ready") }),
    ...(input.readyResponse !== undefined && { readyResponse: responseOf(input.readyResponse) }),
    ...(input.timeout !== undefined && { timeout: input.timeout }),
  });
}

function nameOf(resource: Resource | undefined): string {
  const path = resource?.path ?? "";
  return (
    path
      .split("/")
      .filter((part) => part && !part.startsWith(":"))
      .pop() ?? "page"
  );
}

function buttons(where: string | RegExp | Where, at: string): readonly (Locate | LocateFn)[] {
  return typeof where === "string" || where instanceof RegExp
    ? Object.freeze([{ role: "button", name: where } as Locate])
    : toLocates(where, at);
}

function deleteDef(spec: DeleteSpec | undefined, inMenu: boolean): DeleteDef | undefined {
  if (spec === undefined) return undefined;
  const confirm = spec.confirm;
  const name = spec.name ?? "Delete";
  return Object.freeze({
    locate: spec.locate
      ? toLocates(spec.locate, "delete.locate")
      : inMenu
        ? Object.freeze([
            { role: "menuitem", name },
            { role: "button", name },
          ] as Locate[])
        : buttons(name, "delete.name"),
    confirm: confirmDef(confirm, "delete.confirm"),
    ...(spec.success !== undefined && { success: successDefOf(spec.success) }),
  });
}

function confirmDef(confirm: DeleteSpec["confirm"], at: string): DeleteDef["confirm"] {
  return confirm === false
    ? false
    : Object.freeze({
        within: confirm?.within
          ? toLocates(confirm.within, `${at}.within`)
          : Object.freeze([{ role: "alertdialog" }, { role: "dialog" }] as Locate[]),
        confirm: confirm?.confirm ?? "Delete",
        cancel: confirm?.cancel ?? "Cancel",
      });
}

function deniedDef(spec: DeniedSpec | undefined): DeniedDef {
  return Object.freeze({
    ...(spec?.text !== undefined && { text: spec.text }),
    ...(spec?.url !== undefined && { url: spec.url }),
    element: spec?.element
      ? toLocates(spec.element, "denied.element")
      : Object.freeze([{ role: "alert" } as Locate]),
  });
}

function attempt<T>(problems: string[], make: () => T): T | undefined {
  try {
    return make();
  } catch (error) {
    problems.push((error as Error).message);
    return undefined;
  }
}
