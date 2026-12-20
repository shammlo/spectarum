import { expect, type Locator, type Page } from "@playwright/test";
import type { BuiltDependency, CaseContext } from "@spectarum/core";
import type {
  ColumnDef,
  DeniedDef,
  FieldValue,
  OptionLabel,
  RecordValues,
  ShownContext,
  TableSpec,
} from "@spectarum/ui";
import { FormError, find, type Root, resolve, showRow } from "./locate.js";
import { openPage } from "./page-load.js";
import { setUpPage } from "./page-setup.js";
import { optionOf } from "./resource-form.js";
import { type FormCaseContext, pageOf, signInAt } from "./suite-shared.js";
import type { PageSuiteOptions } from "./table.js";

export const TIMEOUT = 5000;

/** The cells a header row holds, to count a header's place among them. */
const HEADER_ROW_CELLS =
  "td, th, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]";

/** One case's page: signed in, open at the table's url. */
/** How long the page sends no request before a table counts as settled, in milliseconds. */
const QUIET_MS = 500;

export class TablePage {
  private constructor(
    readonly spec: TableSpec,
    readonly page: Page,
    readonly context: FormCaseContext,
    readonly table: Locator,
    readonly timeout: number,
  ) {}

  static async open(
    spec: TableSpec,
    options: PageSuiteOptions,
    context: CaseContext,
    where: string,
    as?: readonly string[],
  ): Promise<TablePage> {
    const full = { ...context, page: pageOf(context, where) } as FormCaseContext;
    const how = as ? { ...options.signIn, as } : options.signIn;
    await signInAt(spec.resource.platform, how, full);
    const timeout = spec.timeout ?? TIMEOUT;
    await options.beforeOpen?.(full.page, full);
    await setUpPage(full.page, options);
    await openPage(full.page, spec.url, spec, spec.name, timeout, spec.denied);
    await options.afterLoad?.(full.page, full);
    // A user refused the page has no table; the case checks what it shows instead.
    const table = resolveFirst(full.page, spec.locate);
    return new TablePage(spec, full.page, full, table, timeout);
  }

  /** The record each dependency field got, for the records this case made. */
  private readonly related = new Map<string, BuiltDependency>();

  /** A record made through the API for this case (deleted afterwards). */
  async create(): Promise<RecordValues> {
    const built = await this.context.build(this.spec.resource);
    for (const [key, dependency] of Object.entries(built.dependencies)) {
      this.related.set(key, dependency);
    }
    return (await this.context.create(this.spec.resource, built.body as never)) as RecordValues;
  }

  reload(): Promise<unknown> {
    return this.page.reload();
  }

  /**
   * Watches the page's requests from now on. `settled()` then waits until none is in flight and
   * none has started for a moment (up to the timeout): after a filter is filled, the table has
   * fetched its rows again and shows them, so what was on the page before proves nothing.
   */
  watchRequests(): { settled(): Promise<void> } {
    const page = this.page;
    let inFlight = 0;
    let last = Date.now();
    const started = () => {
      inFlight++;
      last = Date.now();
    };
    const ended = () => {
      inFlight = Math.max(0, inFlight - 1);
      last = Date.now();
    };
    page.on("request", started);
    page.on("requestfinished", ended);
    page.on("requestfailed", ended);
    const deadline = () => Date.now() + Math.min(this.timeout, 5000);
    return {
      async settled() {
        // A quiet moment long enough for a debounced search or filter to send its request.
        const until = deadline();
        while (Date.now() < until && (inFlight > 0 || Date.now() - last < QUIET_MS)) {
          await page.waitForTimeout(50);
        }
        page.off("request", started);
        page.off("requestfinished", ended);
        page.off("requestfailed", ended);
      },
    };
  }

  rows(): Locator {
    return this.table.getByRole("row");
  }

  /**
   * The rows that show a record. When the row field is a column with its own `text`, by that
   * cell's whole text (an order's `#12`, not every row with a 12 in it); else any row that
   * holds the record's value.
   */
  async rowsFor(record: RecordValues): Promise<Locator> {
    const column = this.spec.columns.find((c) => c.key === this.spec.row && c.text);
    if (!column) return this.rows().filter({ hasText: String(record[this.spec.row]) });
    const shown = await this.shown(column, record);
    const whole =
      shown instanceof RegExp
        ? shown
        : new RegExp(`^\\s*${shown.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
    const cells = this.page.locator("td, th, [role=cell], [role=gridcell], [role=rowheader]");
    return this.rows().filter({ has: cells.filter({ hasText: whole }) });
  }

  /** The record's row, searched for when it is not on the page. */
  async rowOf(record: RecordValues): Promise<Locator> {
    const value = String(record[this.spec.row]);
    const row = await this.rowsFor(record);
    await showRow(this.page, row, value, this.timeout);
    return row.first();
  }

  /**
   * The rows of several records, on the page at the same time: as the page shows them, else
   * after one search for the start their values share. Searching for each in turn would reload
   * the table between them, and many tables clear their selection when they reload.
   */
  async rowsOf(records: readonly RecordValues[]): Promise<Locator[]> {
    const values = records.map((record) => String(record[this.spec.row]));
    const rows: Locator[] = [];
    for (const record of records) rows.push((await this.rowsFor(record)).first());
    const soon = Math.min(this.timeout, 1500);
    try {
      await Promise.all(rows.map((row) => row.waitFor({ state: "visible", timeout: soon })));
      return rows;
    } catch {
      // Not all on this page of the table: search for what they share.
    }
    const shared = commonStart(values);
    if (!this.spec.search || shared.length < 3) {
      throw new FormError(
        `${this.spec.name}: the rows with ${values.map((v) => `"${v}"`).join(" and ")} are not on the page together, and ${this.spec.search ? "their values share no start to search for" : "the page has no search box"}.`,
      );
    }
    await this.search(shared);
    for (const row of rows) await row.waitFor({ state: "visible", timeout: this.timeout });
    return rows;
  }

  async search(term: string): Promise<void> {
    if (!this.spec.search) throw new FormError(`${this.spec.name}: the page has no search box.`);
    const box = await this.find(this.spec.search, "search");
    await box.fill(term);
  }

  /** What sorts by a column: the button in its header, else the header itself. */
  async header(column: ColumnDef): Promise<Locator> {
    const header = this.table.getByRole("columnheader", { name: column.label }).first();
    const button = header.getByRole("button");
    return (await button.count()) > 0 ? button.first() : header;
  }

  /**
   * The way a column sorts after a click on its header. A header that says so (`aria-sort`) may
   * start either way, and must turn the other way on the next click; one that does not is taken
   * to sort up first, then down.
   */
  async sortedAs(column: ColumnDef, last: Direction | undefined): Promise<Direction> {
    const header = this.table.getByRole("columnheader", { name: column.label }).first();
    const next: Direction = last === "ascending" ? "descending" : "ascending";
    if ((await header.getAttribute("aria-sort")) === null) return next;
    const seen: { now?: Direction } = {};
    await expect(async () => {
      const now = await header.getAttribute("aria-sort");
      if (now === "ascending" || now === "descending") seen.now = now;
      expect(
        seen.now !== undefined && seen.now !== last,
        `${this.spec.name}: the ${String(column.label)} header's aria-sort after a click (it was ${last ?? "unsorted"})`,
      ).toBe(true);
    }).toPass({ timeout: this.timeout });
    return seen.now as Direction;
  }

  /** The column's position among the cells of a row. */
  async index(column: ColumnDef): Promise<number> {
    // The table may still be rendering (after a reload, or while its data loads): wait for the
    // column's header before reading positions.
    const deadline = Date.now() + this.timeout;
    for (;;) {
      const at = await this.headerAt(column);
      if (at !== undefined || Date.now() >= deadline) return this.found(column, at);
      await this.page.waitForTimeout(100);
    }
  }

  private async found(column: ColumnDef, at: number | undefined): Promise<number> {
    if (at !== undefined) return at;
    const headers = await this.headers();
    throw new FormError(
      `${this.spec.name}: no column "${String(column.label)}" after ${this.timeout} ms (columns: ${headers.map((h) => h.text).join(", ") || "none yet"}).`,
    );
  }

  private async headerAt(column: ColumnDef): Promise<number | undefined> {
    const match = (await this.headers()).find((header) => matches(header.text, column.label, true));
    return match?.at;
  }

  /** Each column header's text and position, counted within its own row. */
  private async headers(): Promise<{ text: string; at: number }[]> {
    // Counted within the header's own row, so a row of grouped headers above it does not shift it.
    return this.table.getByRole("columnheader").evaluateAll(
      (found, cells) =>
        found.map((header) => ({
          // biome-ignore lint/performance/useDomNodeTextContent: innerText leaves out hidden text.
          text: (header as HTMLElement).innerText.trim(),
          at: [...(header.parentElement?.children ?? [])]
            .filter((cell) => cell.matches(cells))
            .indexOf(header),
        })),
      HEADER_ROW_CELLS,
    );
  }

  cell(row: Locator, index: number): Locator {
    return row
      .locator(":scope > td, :scope > th, :scope > [role=cell], :scope > [role=gridcell]")
      .nth(index);
  }

  /**
   * The text of a column in every row, its position read again each time: a table can add a
   * column after it first shows (a checkbox column once the user's permissions load), which moves
   * the others along.
   */
  async textsOf(column: ColumnDef): Promise<string[]> {
    return this.columnTexts(await this.index(column));
  }

  /** The text of one column in every row that has cells. */
  async columnTexts(index: number): Promise<string[]> {
    return this.table.evaluate((table, at) => {
      const rows = [...table.querySelectorAll("tr, [role=row]")].filter(
        (row) => row.querySelector("td, [role=cell], [role=gridcell]") !== null,
      );
      return rows.map((row) => {
        const cells = [...row.children].filter((cell) =>
          cell.matches("td, th, [role=cell], [role=gridcell]"),
        );
        return (cells[at]?.textContent ?? "").trim();
      });
    }, index);
  }

  /** What a column shows for a record. */
  async shown(column: ColumnDef, record: RecordValues): Promise<string | RegExp> {
    return column.text
      ? await column.text(record, shownContextOf(this.context))
      : String(record[column.key] ?? "");
  }

  /** The option a filter picks for a record: its related record's label, or its value. */
  async option(
    key: string,
    optionLabel: OptionLabel | undefined,
    record: RecordValues,
  ): Promise<FieldValue> {
    const value = record[key];
    if (!optionLabel) return { value: String(value) };
    const related = this.related.get(key);
    if (!related) {
      throw new FormError(
        `${this.spec.name} › filters.${key}: optionLabel needs the related record, and ${key} is not one of the resource's dependsOn.`,
      );
    }
    const read = await this.context.client(related.resource).retrieve(related.id, {
      expect: 200,
    });
    return optionOf(optionLabel(read.body as RecordValues));
  }

  /** Waits until the rows' texts pass a check, as the table re-renders. */
  async expectRows(
    what: string,
    check: (texts: string[]) => boolean | Promise<boolean>,
  ): Promise<void> {
    await expect(async () => {
      // Rows with data cells: not the header row, however many there are, or none.
      const cells = this.page.locator("td, [role=cell], [role=gridcell]");
      const body = await this.rows().filter({ has: cells }).allInnerTexts();
      expect(await check(body), `${this.spec.name}: ${what}. Rows:\n${body.join("\n")}`).toBe(true);
    }).toPass({ timeout: this.timeout });
  }

  async enabled(where: TableSpec["locate"]): Promise<boolean> {
    return (await this.find(where, "button")).isEnabled();
  }

  /**
   * A row's action: found in the row, or, with a `rowMenu`, in the menu that the row's menu
   * button opens (menus are often rendered outside the table, so it is looked for in the page).
   */
  async rowAction(row: Locator, where: Parameters<typeof find>[1], what: string): Promise<Locator> {
    if (!this.spec.rowMenu) return this.find(where, what, row);
    await this.openRowMenu(row);
    return this.find(where, what);
  }

  /** Whether the row shows its actions menu button now. */
  async hasRowMenu(row: Locator): Promise<boolean> {
    if (!this.spec.rowMenu) return false;
    try {
      await find(row, this.spec.rowMenu, "the row's actions menu", 0);
      return true;
    } catch {
      return false;
    }
  }

  /** Opens the row's actions menu, when the table has one; `false` when the row shows none. */
  async openRowMenu(row: Locator): Promise<boolean> {
    if (!this.spec.rowMenu) return false;
    const button = await this.find(this.spec.rowMenu, "the row's actions menu", row);
    await button.click();
    return true;
  }

  async find(where: Parameters<typeof find>[1], what: string, root: Root = this.page) {
    return find(root, where, `${this.spec.name} › ${what}`, this.timeout);
  }
}

export async function expectDenied(page: Page, denied: DeniedDef, timeout: number): Promise<void> {
  if (denied.url !== undefined) await expect(page).toHaveURL(denied.url, { timeout });
  if (denied.text !== undefined) {
    await expect(page.getByText(denied.text).first()).toBeVisible({ timeout });
  }
  if (denied.url === undefined || denied.element.length > 0) {
    await expect(resolveFirst(page, denied.element)).toBeVisible({ timeout });
  }
}

function resolveFirst(page: Page, where: TableSpec["locate"]): Locator {
  const [first, ...rest] = where.map((item) => resolve(page, item));
  return rest.reduce((all, next) => all.or(next), first as Locator).first();
}

export function shownContextOf(context: CaseContext): ShownContext {
  return {
    async retrieve(resource, id) {
      return (await context.client(resource).retrieve(id, { expect: 200 })).body as RecordValues;
    },
  };
}

export function matches(text: string, expected: string | RegExp, exact = false): boolean {
  if (typeof expected !== "string") return expected.test(text);
  return exact ? text === expected : text.trim() === expected.trim();
}

export type Direction = "ascending" | "descending";

/** The text every value starts with: `["SP-1-W2-4", "SP-1-W2-5"]` → `"SP-1-W2-"`. */
export function commonStart(values: readonly string[]): string {
  const [first = "", ...rest] = values;
  let end = first.length;
  for (const value of rest) {
    let i = 0;
    while (i < end && i < value.length && value[i] === first[i]) i++;
    end = i;
  }
  return first.slice(0, end);
}

/** Digits grouped in threes, as a page shows a number: `2,000`, `1 234 567`, `12,500.75`. */
const GROUPED = /^[-+]?\d{1,3}(?:([, \u00a0\u202f])\d{3})(?:\1\d{3})*(?:\.\d+)?$/;

/** A currency sign before the number, after its minus sign if any: `$12.50`, `-€3`, `−£4`. */
const LEADING_SIGN = /^([-+\u2212]?)\s*\p{Sc}\s*/u;
/** A currency sign or a percent sign after the number: `12,50 €`, `15%`. */
const TRAILING_SIGN = /\s*(?:\p{Sc}|%)$/u;

/**
 * A cell's text as a number, its thousands separators and a currency or percent sign dropped
 * (`$1,250.00`, `15%`); `NaN` when it is not one.
 */
export function cellNumber(text: string): number {
  const trimmed = text
    .trim()
    .replace(LEADING_SIGN, "$1")
    .replace(TRAILING_SIGN, "")
    .replace(/^\u2212/, "-");
  if (trimmed === "") return Number.NaN;
  return Number(GROUPED.test(trimmed) ? trimmed.replace(/[, \u00a0\u202f]/g, "") : trimmed);
}

/** Whether texts are in order, as numbers, dates or words, ignoring case where it helps. */
export function sorted(texts: readonly string[], direction: Direction): boolean {
  if (texts.length < 2) return false;
  const numeric = texts.every((text) => !Number.isNaN(cellNumber(text)));
  const orders = numeric
    ? [(a: string, b: string) => cellNumber(a) - cellNumber(b)]
    : [
        (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }),
        (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0),
      ];
  return orders.some((order) =>
    texts.every((text, i) => {
      if (i === 0) return true;
      const step = order(texts[i - 1] as string, text);
      return direction === "ascending" ? step <= 0 : step >= 0;
    }),
  );
}
