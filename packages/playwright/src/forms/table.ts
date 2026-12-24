import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import { type CaseContext, type TestCase, type TestSuite, testCase } from "@spectarum/core";
import { rebuildable, rejectUnknown } from "@spectarum/core/internal";
import {
  type ColumnDef,
  type DetailSpec,
  type Field,
  type FieldValue,
  formSpec,
  type RecordValues,
  type TableSpec,
} from "@spectarum/ui";
import { A11Y_CASE, type A11yOptions, a11yOptions, expectAccessible } from "./a11y.js";
import { CHOICES } from "./controls.js";
import { openForm } from "./driver.js";
import { FormError, find } from "./locate.js";
import { openPage } from "./page-load.js";
import { PAGE_SETUP_KEYS, type PageSetupOptions, pageSuite, setUpPage } from "./page-setup.js";
import {
  type FormCaseContext,
  pageOf,
  type SuiteSignIn,
  signInAt,
  webDefaults,
  withSkips,
} from "./suite-shared.js";
import {
  type Direction,
  expectDenied,
  matches,
  shownContextOf,
  sorted,
  TablePage,
  TIMEOUT,
} from "./table-page.js";

/** What `tableSuite` and `detailSuite` take: sign-in, hooks and extra checks. */
export interface PageSuiteOptions extends PageSetupOptions {
  /** The suite's title. Defaults to the spec's name: "staff table". */
  readonly title?: string;
  /**
   * Signs the browser in through the API, as the form suites do: `{ storage: "sessionStorage", key: "token" }`.
   * Permission cases sign in as users with chosen permissions (needs `access` in the config).
   */
  readonly signIn: SuiteSignIn;
  /** Cases to skip, by title or id, each with the reason. */
  readonly skip?: Readonly<Record<string, string>>;
  /** Tags for every case. */
  readonly tags?: readonly string[];
  /** Run its cases one after another, never side by side. */
  readonly serial?: boolean;
  /** Runs before the page opens, on the test's page: set a cookie, mock a request. */
  beforeOpen?(page: Page, context: FormCaseContext): unknown;
  /** Runs once the page has loaded (and is `ready`): close a tour, accept a banner. */
  afterLoad?(page: Page, context: FormCaseContext): unknown;
  /**
   * Adds a case that runs axe on the page, with a record of the case's own on it: `true`, or
   * which rules and impacts count. Needs `@axe-core/playwright` installed.
   */
  readonly a11y?: boolean | A11yOptions;
}

const KEYS = {
  title: 1,
  signIn: 1,
  skip: 1,
  tags: 1,
  serial: 1,
  beforeOpen: 1,
  afterLoad: 1,
  a11y: 1,
  ...PAGE_SETUP_KEYS,
} satisfies Record<keyof PageSuiteOptions, unknown>;

/**
 * Every case a data table page implies, one test per case, on records each case creates through
 * the API (and deletes afterwards):
 *
 * - **shows a record in its row**, each column with the record's value;
 * - **searches by** each search field of the resource's `table`: the record is found, and every
 *   row matches;
 * - **filters by** each filter given: the record shows, and every row has its value;
 * - **filters by `key` range** for each of the spec's `ranges`: both bounds get the record's own
 *   value (a date control its day), and the record shows;
 * - **sorts by** each ordering field that is a column, both ways;
 * - **moves between pages** (on more than a page of its own records);
 * - **opens a record's detail page**, **deletes a record after confirming**, **keeps it when
 *   deleting is cancelled**;
 * - with the spec's `columnToggle`, `export`, `bulk`, `summary` and `keepsState`: **hides and
 *   shows a column**, **exports the rows as CSV**, **deletes selected records in bulk**, **counts
 *   the rows it shows** and **keeps its search after a reload**;
 * - per permission: **shows `label` with `p`** and **hides `label` without `p`**, and the page
 *   **refuses a user without** the table's own permission.
 */
export function tableSuite(spec: TableSpec, options: PageSuiteOptions): TestSuite {
  return rebuildable(tableCasesSuite(spec, options), ({ web }) =>
    tableCasesSuite(spec, { ...webDefaults(web, ["a11y"]), ...options }),
  );
}

function tableCasesSuite(spec: TableSpec, options: PageSuiteOptions): TestSuite {
  const where = `tableSuite(${spec.name})`;
  rejectUnknown(where, options, KEYS);
  const cases: TestCase[] = [];
  const add = (title: string, run: (page: TablePage) => Promise<void>, as?: readonly string[]) =>
    cases.push(
      testCase(title, async (context) => {
        const page = await TablePage.open(spec, options, context, where, as);
        await run(page);
      }),
    );

  const a11y = a11yOptions(options.a11y);
  if (a11y) {
    add(A11Y_CASE, async (page) => {
      // A row of its own, so the table's cells and row actions are checked too.
      await page.rowOf(await page.create());
      await expectAccessible(page.page, a11y, spec.name);
    });
  }

  add("shows a record in its row", async (page) => {
    const record = await page.create();
    const row = await page.rowOf(record);
    for (const column of spec.columns) {
      const shown = await page.shown(column, record);
      // The column's position is read again on each try: a column added late moves the others.
      await expect(async () => {
        await expect(page.cell(row, await page.index(column))).toHaveText(shown, {
          timeout: 1000,
        });
      }).toPass({ timeout: page.timeout });
    }
  });

  if (spec.search) {
    for (const field of spec.searchFields) {
      add(`searches by ${field}`, async (page) => {
        const record = await page.create();
        const term = String(record[field]);
        await page.search(term);
        await page.expectRows(`every row has "${term}"`, (texts) =>
          texts.every((text) => text.toLowerCase().includes(term.toLowerCase())),
        );
        await expect(await page.rowsFor(record)).toHaveCount(1);
      });
    }
  }

  const empty = spec.empty;
  if (empty !== undefined && spec.search && spec.searchFields.length > 0) {
    add("shows the empty state when nothing matches", async (page) => {
      // A value made for this case: no record holds it.
      await page.search(page.context.run.unique("nothing"));
      await expect(page.page.getByText(empty).first()).toBeVisible({ timeout: page.timeout });
    });
  }

  for (const [key, field] of Object.entries(spec.filters)) {
    add(`filters by ${key}`, async (page) => {
      const record = await page.create();
      // The filter's options were read as the page opened, before the related record (the
      // product's category) existed: read them again.
      if (field.def.optionLabel) await page.reload();
      const option = await page.option(key, field.def.optionLabel, record);
      // `{ value }` picks an option by its value; a field typed into takes the text itself.
      const value =
        typeof option === "object" && option !== null && !Array.isArray(option) && "value" in option
          ? CHOICES.has(field.def.kind)
            ? option
            : option.value
          : option;
      const requests = page.watchRequests();
      const dialog = spec.filterDialog;
      if (dialog) {
        // Open the dialog, pick the filter (and its operator), give the value, apply.
        const column = spec.columns.find((c) => c.key === key)?.label;
        const name = dialog.names?.[key] ?? (typeof column === "string" ? column : key);
        const operator = dialog.operator;
        const option =
          operator === undefined
            ? undefined
            : typeof operator.option === "string"
              ? operator.option
              : operator.option[key];
        const form = await openForm(
          page.page,
          formSpec({
            name: `${spec.name} filter`,
            open: { name: dialog.open },
            ...(dialog.scope !== undefined && { scope: dialog.scope }),
            submit: { name: dialog.apply ?? "Apply" },
            fields: {
              $filter: dialog.field,
              ...(operator && option !== undefined && { $operator: operator.field }),
              [key]: field,
            },
          }),
          {
            navigate: false,
            api: page.context.api,
            values: {
              $filter: name,
              ...(option !== undefined && { $operator: option }),
              [key]: value,
            },
          },
        );
        await form.fill();
        await form.submit();
      } else {
        const filter = formSpec({ name: `${spec.name} filter`, fields: { [key]: field } });
        const form = await openForm(page.page, filter, {
          navigate: false,
          api: page.context.api,
          values: { [key]: value },
        });
        await form.fill();
      }
      // The rows before the filter was given prove nothing: wait for the table to fetch again.
      await requests.settled();
      const column = spec.columns.find((c) => c.key === key);
      if (column) {
        const expected = await page.shown(column, record);
        await page.expectRows(`every row's ${key} is ${String(expected)}`, async () => {
          const values = await page.textsOf(column);
          return values.length > 0 && values.every((value) => matches(value, expected));
        });
      }
      await page.rowOf(record);
    });
  }

  for (const [key, range] of Object.entries(spec.ranges ?? {})) {
    add(`filters by ${key} range`, async (page) => {
      const record = await page.create();
      const own = record[range.field];
      // Both bounds are the record's own value: a date control gets its day, a datetime its minute.
      const bound = (field: Field): FieldValue => {
        if (typeof own !== "string") return own as FieldValue;
        if (field.def.kind === "date") return own.slice(0, 10);
        if (field.def.kind === "datetime") return own.slice(0, 16);
        return own;
      };
      const requests = page.watchRequests();
      const form = await openForm(
        page.page,
        formSpec({ name: `${spec.name} ${key} range`, fields: { from: range.from, to: range.to } }),
        {
          navigate: false,
          api: page.context.api,
          values: { from: bound(range.from), to: bound(range.to) },
        },
      );
      await form.fill();
      // The rows before the range was given prove nothing: wait for the table to fetch again.
      await requests.settled();
      // A column that shows the bound as it was filled (a day): every row shows it too.
      const column = spec.columns.find((c) => c.key === range.field);
      const day = bound(range.from);
      if (column && typeof day === "string" && (await page.shown(column, record)) === day) {
        await page.expectRows(`every row's ${range.field} is ${day}`, async () => {
          const values = await page.textsOf(column);
          return values.length > 0 && values.every((value) => value.trim() === day);
        });
      }
      await page.rowOf(record);
    });
  }

  for (const field of spec.sort) {
    add(`sorts by ${field}`, async (page) => {
      await page.create();
      await page.create();
      await page.reload();
      const column = spec.columns.find((c) => c.key === field) as ColumnDef;
      // Waits for the table to render its headers before clicking one.
      await page.index(column);
      let last: Direction | undefined;
      for (let click = 0; click < 2; click++) {
        await (await page.header(column)).click();
        const direction = await page.sortedAs(column, last);
        await page.expectRows(`${field} ${direction}`, async () =>
          sorted(await page.textsOf(column), direction),
        );
        last = direction;
      }
    });
  }

  if (spec.pagination) {
    const { next, previous } = spec.pagination;
    add("moves between pages", async (page) => {
      // The case's own records fill more than a page, so a second page exists whatever other
      // tests running in parallel create and delete meanwhile.
      let own = 0;
      for (;;) {
        await page.create();
        own++;
        await page.reload();
        await page.expectRows("rows", (texts) => texts.length > 0);
        const onPage = (await page.columnTexts(0)).length;
        if (own > onPage && (await page.enabled(next))) break;
        if (own === 200) {
          throw new FormError(`${where}: no second page after creating 200 records.`);
        }
      }
      const first = await page.columnTexts(await page.index(spec.columns[0] as ColumnDef));
      await (await page.find(next, "next")).click();
      await page.expectRows("another page's rows", async () => {
        const shown = await page.columnTexts(await page.index(spec.columns[0] as ColumnDef));
        return shown.length > 0 && shown.join("\n") !== first.join("\n");
      });
      await (await page.find(previous, "previous")).click();
      await expect(await page.find(previous, "previous")).toBeDisabled();
    });
  }

  if (spec.detail !== undefined) {
    const detail = spec.detail;
    add("opens a record's detail page", async (page) => {
      const record = await page.create();
      const row = await page.rowOf(record);
      await row.getByRole("link").first().click();
      const id = String(record[spec.resource.idField ?? "id"]);
      await expect(page.page).toHaveURL(new RegExp(`${escapeRegExp(detail.replace(":id", id))}$`));
    });
  }

  if (spec.delete) {
    const del = spec.delete;
    add("deletes a record after confirming", async (page) => {
      const record = await page.create();
      const row = await page.rowOf(record);
      await (await page.rowAction(row, del.locate, "delete")).click();
      if (del.confirm) {
        const dialog = await page.find(del.confirm.within, "the confirm dialog");
        await dialog.getByRole("button", { name: del.confirm.confirm }).click();
      }
      if (del.success?.text !== undefined) {
        await expect(page.page.getByText(del.success.text).first()).toBeVisible();
      }
      await expect(await page.rowsFor(record)).toHaveCount(0);
      const id = record[spec.resource.idField ?? "id"] as string | number;
      await page.context.client(spec.resource).retrieve(id, { expect: [404, 410] });
    });
    if (del.confirm) {
      const confirm = del.confirm;
      add("keeps a record when deleting is cancelled", async (page) => {
        const record = await page.create();
        const row = await page.rowOf(record);
        await (await page.rowAction(row, del.locate, "delete")).click();
        const dialog = await page.find(confirm.within, "the confirm dialog");
        await dialog.getByRole("button", { name: confirm.cancel }).click();
        await expect(dialog).toBeHidden();
        await expect(row).toBeVisible();
      });
    }
  }

  addExtraCases(spec, add, where);

  // Who may see what. Each user has the table's own permission and the one being checked.
  const view = spec.viewPermission;
  for (const [label, needs] of Object.entries(spec.permissions)) {
    const control = (page: TablePage) =>
      page.page
        .getByRole("button", { name: label, exact: true })
        .or(page.page.getByRole("link", { name: label, exact: true }))
        .or(page.page.getByRole("menuitem", { name: label, exact: true }));
    add(
      `shows ${label} with ${needs.join(", ")}`,
      async (page) => {
        const row = await page.rowOf(await page.create());
        // A row action in a menu shows once the menu is open; a page button already does.
        if ((await control(page).count()) === 0) await page.openRowMenu(row);
        await expect(control(page).first()).toBeVisible();
      },
      unique([...view, ...needs]),
    );
    add(
      `hides ${label} without ${needs.join(", ")}`,
      async (page) => {
        const row = await page.rowOf(await page.create());
        // The menu may hold it, or be gone when it would hold nothing.
        if (page.spec.rowMenu && (await page.hasRowMenu(row))) await page.openRowMenu(row);
        await expect(control(page)).toHaveCount(0);
      },
      view.filter((p) => !needs.includes(p)),
    );
  }
  if (view.length > 0) {
    add(
      `refuses a user without ${view.join(", ")}`,
      async (page) => expectDenied(page.page, spec.denied, page.timeout),
      [],
    );
  }

  return pageSuite(
    options.title ?? spec.name,
    withSkips(cases, options.skip, where),
    options,
    where,
  );
}

/** The cases a table spec asks for besides the standard ones: columns, export, bulk, count, state. */
function addExtraCases(
  spec: TableSpec,
  add: (title: string, run: (page: TablePage) => Promise<void>) => void,
  where: string,
): void {
  const toggle = spec.columnToggle;
  if (toggle) {
    add("hides and shows a column", async (page) => {
      await page.rowOf(await page.create());
      const column = spec.columns.at(-1) as ColumnDef;
      const header = () => page.table.getByRole("columnheader", { name: column.label });
      await expect(header().first()).toBeVisible({ timeout: page.timeout });
      const flip = async () => {
        const option = page.page
          .getByRole("menuitemcheckbox", { name: column.label })
          .or(page.page.getByRole("checkbox", { name: column.label }))
          .or(page.page.getByRole("switch", { name: column.label }))
          .first();
        if (!(await option.isVisible()))
          await (await page.find(toggle, "the column toggle")).click();
        await option.click();
      };
      await flip();
      await expect(
        header(),
        `${where}: the ${column.key} column stayed after hiding it`,
      ).toHaveCount(0);
      await flip();
      await expect(header().first()).toBeVisible({ timeout: page.timeout });
    });
  }

  const exporter = spec.export;
  if (exporter) {
    add("exports the rows as CSV", async (page) => {
      const record = await page.create();
      await page.rowOf(record);
      const button = await page.find(exporter, "the export button");
      const [download] = await Promise.all([
        page.page.waitForEvent("download", { timeout: page.timeout }),
        button.click(),
      ]);
      const name = download.suggestedFilename();
      if (!/\.csv$/i.test(name)) {
        throw new FormError(
          `${where}: the export is named ${JSON.stringify(name)}, not a .csv file.`,
        );
      }
      const text = (await readFile(await download.path(), "utf8")).replace(/^\uFEFF/, "");
      const [head = "", ...lines] = text.split(/\r?\n/);
      const missing = spec.columns.filter((column) =>
        typeof column.label === "string"
          ? !head.toLowerCase().includes(column.label.toLowerCase())
          : !column.label.test(head),
      );
      if (missing.length > 0) {
        throw new FormError(
          `${where}: the CSV's header does not name ${missing.map((c) => c.key).join(", ")}: ${JSON.stringify(head)}.`,
        );
      }
      const value = String(record[spec.row]);
      if (!lines.some((line) => line.includes(value))) {
        throw new FormError(
          `${where}: the CSV (${lines.length} rows) has no row with ${JSON.stringify(value)}, the case's own record.`,
        );
      }
    });
  }

  const bulk = spec.bulk;
  if (bulk) {
    add("deletes selected records in bulk", async (page) => {
      // Both on the page at once: a table that shows the newest first.
      const records = [await page.create(), await page.create()];
      await page.reload();
      const boxes: Locator[] = [];
      for (const row of await page.rowsOf(records)) {
        const box = bulk.select
          ? await page.find(bulk.select, "the row's checkbox", row)
          : row.getByRole("checkbox").first();
        await box.check();
        boxes.push(box);
      }
      for (const box of boxes) {
        await expect(box, `${where}: a selected row's checkbox was cleared`).toBeChecked();
      }
      await (await page.find(bulk.action, "the bulk action")).click();
      if (bulk.confirm) {
        const dialog = await page.find(bulk.confirm.within, "the confirm dialog");
        await dialog.getByRole("button", { name: bulk.confirm.confirm }).click();
      }
      for (const record of records) {
        await expect(await page.rowsFor(record)).toHaveCount(0, {
          timeout: page.timeout,
        });
        const id = record[spec.resource.idField ?? "id"] as string | number;
        await page.context.client(spec.resource).retrieve(id, { expect: [404, 410] });
      }
    });
  }

  const summary = spec.summary;
  if (summary) {
    add("counts the rows it shows", async (page) => {
      const record = await page.create();
      if (spec.search) {
        await page.search(String(record[spec.row]));
        await expect(await page.rowsFor(record)).toHaveCount(1, {
          timeout: page.timeout,
        });
      } else {
        await page.reload();
        await page.rowOf(record);
      }
      const shown = page.page.getByText(summary).first();
      await expect(async () => {
        const count = Number(
          summary.exec((await shown.textContent()) ?? "")?.[1]?.replace(/[,\s]/g, ""),
        );
        const rows = await page
          .rows()
          .filter({ has: page.page.locator("td, [role=cell], [role=gridcell]") })
          .count();
        expect(count, `${where}: the summary says ${count} with ${rows} rows shown`).toBe(rows);
      }).toPass({ timeout: page.timeout });
    });
  }

  if (spec.keepsState && spec.search) {
    add("keeps its search after a reload", async (page) => {
      const record = await page.create();
      const term = String(record[spec.row]);
      await page.search(term);
      // Every row matches before the reload: a search box that writes the URL a moment after
      // typing stops has then written it.
      await page.expectRows(
        `every row has "${term}"`,
        (texts) =>
          texts.length > 0 &&
          texts.every((text) => text.toLowerCase().includes(term.toLowerCase())),
      );
      await page.reload();
      const box = await page.find(spec.search as NonNullable<TableSpec["locate"]>, "search");
      await expect(box, `${where}: the search box was emptied by a reload`).toHaveValue(term);
      await page.expectRows(`every row has "${term}" after a reload`, (texts) =>
        texts.every((text) => text.toLowerCase().includes(term.toLowerCase())),
      );
    });
  }
}

/**
 * A detail page's cases, on a record each case creates through the API: **shows a record's
 * values**, each under its label, and **refuses a user without** `retrieve`'s permission.
 */
export function detailSuite(spec: DetailSpec, options: PageSuiteOptions): TestSuite {
  return rebuildable(detailCasesSuite(spec, options), ({ web }) =>
    detailCasesSuite(spec, { ...webDefaults(web, ["a11y"]), ...options }),
  );
}

function detailCasesSuite(spec: DetailSpec, options: PageSuiteOptions): TestSuite {
  const where = `detailSuite(${spec.name})`;
  rejectUnknown(where, options, KEYS);
  const open = async (context: CaseContext, as?: readonly string[]) => {
    const full = { ...context, page: pageOf(context, where) } as FormCaseContext;
    await signInAt(spec.resource.platform, as ? { ...options.signIn, as } : options.signIn, full);
    return full;
  };
  const load = async (full: FormCaseContext, id: string | number) => {
    await options.beforeOpen?.(full.page, full);
    await setUpPage(full.page, options);
    const url = spec.url.replace(":id", encodeURIComponent(String(id)));
    await openPage(full.page, url, spec, spec.name, spec.timeout ?? TIMEOUT, spec.denied);
    await options.afterLoad?.(full.page, full);
  };
  const cases: TestCase[] = [
    testCase("shows a record's values", async (context) => {
      const full = await open(context);
      const created = (await full.create(spec.resource)) as RecordValues;
      const id = created[spec.resource.idField ?? "id"] as string | number;
      const record = (await full.client(spec.resource).retrieve(id, { expect: 200 }))
        .body as RecordValues;
      await load(full, id);
      const shownContext = shownContextOf(full);
      for (const value of spec.values) {
        const expected = value.text
          ? await value.text(record, shownContext)
          : String(record[value.key] ?? "");
        const timeout = spec.timeout ?? TIMEOUT;
        const shown = value.locate
          ? await find(full.page, value.locate, `${spec.name} › ${value.key}`, timeout)
          : valueLocator(full.page, value);
        await expect(shown).toHaveText(expected, { timeout });
      }
    }),
  ];
  const a11y = a11yOptions(options.a11y);
  if (a11y) {
    cases.push(
      testCase(A11Y_CASE, async (context) => {
        const full = await open(context);
        const created = (await full.create(spec.resource)) as RecordValues;
        await load(full, created[spec.resource.idField ?? "id"] as string | number);
        await expectAccessible(full.page, a11y, spec.name);
      }),
    );
  }
  if (spec.viewPermission.length > 0) {
    cases.push(
      testCase(`refuses a user without ${spec.viewPermission.join(", ")}`, async (context) => {
        const created = (await context.create(spec.resource)) as RecordValues;
        const full = await open(context, []);
        const id = String(created[spec.resource.idField ?? "id"]);
        await load(full, id);
        await expectDenied(full.page, spec.denied, spec.timeout ?? TIMEOUT);
      }),
    );
  }
  return pageSuite(
    options.title ?? spec.name,
    withSkips(cases, options.skip, where),
    options,
    where,
  );
}

/**
 * Waits for a toast (or any live message): an element with `role="status"`, `role="alert"` or
 * `aria-live` that shows the text.
 */
export async function expectToast(
  page: Page,
  text: string | RegExp,
  options: { readonly timeout?: number } = {},
): Promise<Locator> {
  const toast = page
    .locator('[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])')
    .filter({ hasText: text })
    .first();
  await expect(toast).toBeVisible({ timeout: options.timeout ?? TIMEOUT });
  return toast;
}

/** A detail page's value, found under its label: dt/dd, th/td, a label, or data-spectarum-value. */
function valueLocator(page: Page, value: ColumnDef): Locator {
  const label = value.label;
  const term = (selector: string) =>
    page.locator(selector).filter({
      hasText: typeof label === "string" ? new RegExp(`^\\s*${escapeRegExp(label)}\\s*$`) : label,
    });
  return page
    .locator(`[data-spectarum-value="${value.key}"]`)
    .or(term("dt").locator("xpath=following-sibling::dd[1]"))
    .or(term("th").locator("xpath=following-sibling::td[1]"))
    .first();
}

function unique(items: readonly string[]): string[] {
  return [...new Set(items)];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
