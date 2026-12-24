import {
  type CaseContext,
  type RegisteredResources,
  type Resource,
  suite,
  type TestCase,
  type TestSuite,
  testCase,
} from "@spectarum/core";
import { rejectUnknown } from "@spectarum/core/internal";
import {
  type DetailSpec,
  type FieldDef,
  type FieldValue,
  formSpec,
  type Locate,
  type LocateFn,
  type RecordValues,
  type TableSpec,
} from "@spectarum/ui";
import { A11Y_CASE, type A11yOptions, a11yOptions, expectAccessible } from "./a11y.js";
import type { MobileApp } from "./app.js";
import { type Link, linkTo, openLink } from "./deep-link.js";
import { openForm, scroller } from "./driver.js";
import { FormError, show, sleep, UnsupportedError } from "./errors.js";
import { type Seen, saving, watch } from "./evidence.js";
import { find, shownNow, wayOf } from "./find.js";
import { expectValues, holds, ListScreen, shownFor, TIMEOUT } from "./list-screen.js";
import { byName, type Platform, type TextMatch } from "./selectors.js";
import { withSkips } from "./skips.js";
import { signsOf, waitFor } from "./success.js";
import type { MobileCaseContext } from "./suite.js";

/** What `tableSuite` and `detailSuite` both take. */
export interface ScreenSuiteOptions {
  /** The app the screen is in: `appium({ apk: "./app-release.apk" })`. */
  readonly app: MobileApp;
  /** The suite's title. Defaults to the spec's name: "categories table". */
  readonly title?: string;
  /**
   * The deep link that opens the screen, as a prefix the spec's url is added to (`"demo://app"`
   * opens `demo://app/categories`), or a function of the url and the record. Without it, the
   * screen is the one the app starts on, or the one `beforeOpen` goes to.
   */
  readonly link?: Link;
  /** Cases to skip, by title or id, each with the reason. */
  readonly skip?: Readonly<Record<string, string>>;
  /** Tags for every case. */
  readonly tags?: readonly string[];
  /** Milliseconds to wait for rows and values, unless the spec says. Defaults to 20000. */
  readonly timeout?: number;
  /** The app's platform. Defaults to what the session says. */
  readonly platform?: Platform;
  /** Where a failing case saves what the app showed, as for `formSuite`; `false` saves nothing. */
  readonly artifacts?: string | false;
  /** Keeps a video of each failing case, as for `formSuite`. */
  readonly video?: boolean;
  /** Adds "has no accessibility problems", as for `formSuite`, on the open screen. */
  readonly a11y?: boolean | A11yOptions;
  /**
   * Runs once the app is fresh and the case's records exist, before the link opens: sign in, go
   * to the screen. `context.record` is the case's record.
   */
  beforeOpen?(driver: WebdriverIO.Browser, context: MobileCaseContext): unknown;
}

/** What `tableSuite` takes: the app, how to reach the list, and what a phone does its own way. */
export interface TableSuiteOptions extends ScreenSuiteOptions {
  /** Adds "opens a record's detail screen": tapping a row must show this spec's values. */
  readonly detail?: DetailSpec;
  /**
   * What shows a row's actions, such as Delete, when the row does not: a swipe to the left or
   * right, or a long press.
   */
  readonly reveal?: "swipe-left" | "swipe-right" | "long-press";
}

const SCREEN_KEYS = {
  app: 1,
  title: 1,
  link: 1,
  skip: 1,
  tags: 1,
  timeout: 1,
  platform: 1,
  artifacts: 1,
  video: 1,
  a11y: 1,
  beforeOpen: 1,
} satisfies Record<keyof ScreenSuiteOptions, unknown>;

const TABLE_KEYS = {
  ...SCREEN_KEYS,
  detail: 1,
  reveal: 1,
} satisfies Record<keyof TableSuiteOptions, unknown>;

const WEB_ONLY: Readonly<Record<string, string>> = {
  signIn: "signs a browser in; sign the app in with beforeOpen: signIn(signInForm, credentials)",
  afterLoad: "use beforeOpen",
  serial: "a suite's cases always run one after another on its device",
};

/** What a table spec asks for that a phone's list does not do, one line each. */
function unsupportedTable(spec: TableSpec): string[] {
  const no: Record<string, unknown> = {
    filterDialog: spec.filterDialog,
    ranges: Object.keys(spec.ranges).length > 0 || undefined,
    columnToggle: spec.columnToggle,
    export: spec.export,
    bulk: spec.bulk,
    summary: spec.summary,
    keepsState: spec.keepsState || undefined,
    permissions: Object.keys(spec.permissions).length > 0 || undefined,
    readyResponse: spec.readyResponse,
    "delete.success.url": spec.delete?.success?.url,
    "delete.success.response": spec.delete?.success?.response,
  };
  return Object.keys(no).filter((key) => no[key] !== undefined);
}

function checkOptions(
  where: string,
  options: ScreenSuiteOptions,
  keys: Readonly<Record<string, unknown>>,
): void {
  rejectUnknown(where, options, keys, WEB_ONLY);
  if (typeof options?.app?.open !== "function") {
    throw new TypeError(
      `${where}: give the app the screen is in: { app: appium({ apk: "./app-release.apk" }) }.`,
    );
  }
}

/** A case under way: its context, the session and the records it made. */
interface Run {
  readonly context: MobileCaseContext;
  readonly driver: WebdriverIO.Browser;
  readonly platform: Platform;
  readonly timeout: number;
}

/** Creates the case's records, starts the app, and opens the screen, in that order. */
async function start(
  spec: TableSpec | DetailSpec,
  options: ScreenSuiteOptions,
  context: CaseContext,
  seen: Seen,
  record: RecordValues | undefined,
): Promise<Run> {
  // A deep link starts the app itself, unless beforeOpen needs it running first.
  const linked = options.link !== undefined && !options.beforeOpen;
  const driver = await context.step("open the app", () =>
    options.app.open(linked ? { launch: false } : {}),
  );
  await watch(driver, seen, options);
  const platform = options.platform ?? (driver.isIOS ? "ios" : "android");
  const timeout = spec.timeout ?? options.timeout ?? TIMEOUT;
  const full = {
    ...(context as CaseContext<RegisteredResources>),
    driver,
    ...(record && { record }),
  } as MobileCaseContext;
  await options.beforeOpen?.(driver, full);
  if (options.link !== undefined) {
    const url = linkTo(spec.name, spec.url, spec.resource, record ?? {}, options.link);
    await context.step(`open ${url}`, () => openLink(driver, url));
  }
  if (spec.ready) {
    const ways = spec.ready.map((locate, i) => wayOf(locate, platform, `ready[${i}]`));
    await find(driver, ways, `${spec.name} › ready`, timeout);
  }
  return { context: full, driver, platform, timeout };
}

/** Whether a dialog's locate is only the web's default, a role no phone has. */
function anyDialog(locates: readonly (Locate | LocateFn)[]): boolean {
  return locates.every(
    (l) => typeof l === "object" && "role" in l && /^(alert)?dialog$/.test(l.role) && !l.name,
  );
}

/**
 * The cases a list on a phone implies, from the same `tableSpec` a web table has. Each case creates
 * its records through the API before the app opens the list, and deletes them after:
 *
 * - **shows a record in its row**, with each column's value;
 * - **searches by** each search field: the record is found, and one that does not match is not;
 * - **shows the empty state when nothing matches**, with the spec's `empty`;
 * - **filters by** each filter given: the record shows, and no row with another value;
 * - **opens a record's detail screen**, with `detail`;
 * - **deletes a record after confirming**, and **keeps a record when deleting is cancelled**.
 *
 * A row is found by the identifier `row-<id>`, else as what can be tapped around the text of the
 * spec's `row` field. A phone has no column headers or page buttons: sorting and paging are not
 * tested, and a list that loads more as it scrolls is scrolled to the record.
 *
 * @example
 * register([tableSuite(categoriesTable, { app, link: "demo://app", detail: categoryDetail })]);
 */
export function tableSuite(spec: TableSpec, options: TableSuiteOptions): TestSuite {
  const where = `tableSuite(${spec.name})`;
  checkOptions(where, options, TABLE_KEYS);
  const unsupported = unsupportedTable(spec);
  if (unsupported.length > 0) {
    throw new UnsupportedError(
      `${where}: not supported by @spectarum/appium: ${unsupported.join(", ")}. Give the phone's list a spec without them.`,
    );
  }
  if (spec.detail !== undefined && !options.detail) {
    throw new TypeError(
      `${where}: the spec's rows open ${spec.detail}; give what that screen shows, a detailSpec, as detail.`,
    );
  }
  const a11y = a11yOptions(options.a11y, where);
  const title = options.title ?? spec.name;
  const cases: TestCase[] = [];
  const add = (
    name: string,
    count: 0 | 1 | 2,
    run: (list: ListScreen, records: RecordValues[], run: Run) => Promise<void>,
    related?: (made: Readonly<Record<string, Related>>) => void,
  ) =>
    cases.push(
      testCase(
        name,
        saving(options, title, name, async (context, seen) => {
          const records: RecordValues[] = [];
          for (let i = 0; i < count; i++) {
            const built = await context.build(spec.resource);
            if (i === 0) related?.((built.dependencies ?? {}) as Record<string, Related>);
            records.push(
              (await context.create(spec.resource, built.body as never)) as RecordValues,
            );
          }
          const under = await start(spec, options, context, seen, records[0]);
          const list = new ListScreen(under.driver, spec, under.platform, options.timeout);
          await run(list, records, under);
        }),
      ),
    );
  /** Brings a record's row on the screen: a long list is searched when it can be. */
  const rowOf = async (list: ListScreen, record: RecordValues) => {
    if (spec.search && spec.searchFields.includes(spec.row)) {
      await list.search(String(record[spec.row]));
    }
    return list.rowOf(record);
  };

  add("shows a record in its row", 1, async (list, [record], { context }) => {
    const row = await rowOf(list, record as RecordValues);
    const expected: { key: string; value: TextMatch }[] = [];
    for (const column of spec.columns) {
      const value = await shownFor(column, record as RecordValues, context);
      expected.push({ key: column.key, value });
    }
    let missing = expected;
    let text = "";
    for (let waited = 0; missing.length > 0 && waited < 3000; waited += 250) {
      if (waited > 0) await sleep(250);
      text = await list.textOf(row);
      missing = expected.filter(({ value }) => !holds(text, value));
    }
    if (missing.length > 0) {
      const lines = missing.map(({ key, value }) => `  - ${key}: ${show(value)}`);
      throw new FormError(
        `${spec.name}: the row of ${show(record?.[spec.row])} does not show:\n${lines.join("\n")}\nIt shows ${show(text)}.`,
      );
    }
  });

  if (spec.search) {
    for (const field of spec.searchFields) {
      add(`searches by ${field}`, 2, async (list, records) => {
        const [record, other] = records as [RecordValues, RecordValues];
        const term = String(record[field] ?? "").trim();
        if (term === "") {
          throw new FormError(
            `${spec.name}: the record made for this case has no ${field}, so there is nothing to search for. Have the resource's create body always give one, or skip the case.`,
          );
        }
        await list.search(term);
        await list.rowOf(record);
        const also = spec.searchFields.some((key) =>
          String(other[key] ?? "")
            .toLowerCase()
            .includes(term.toLowerCase()),
        );
        // Both match: the search cannot tell them apart, and only finding the record is checked.
        if (also) return;
        await list.until(
          `searching for ${show(term)} hides ${show(other[spec.row])}, which does not match`,
          async () => !(await list.shows(other)) && !(await list.rows()).some(isOf(spec, other)),
        );
      });
    }
    const { empty } = spec;
    if (empty !== undefined && spec.searchFields.length > 0) {
      add("shows the empty state when nothing matches", 0, async (list, _, { context }) => {
        await list.search(context.run.unique("nothing"));
        const way = wayOf({ text: empty }, list.platform, "empty");
        const label = { how: way.how, all: async () => namedAll(list, empty) };
        await list.until(
          `it shows ${show(empty)}`,
          async () => (await shownNow(list.driver, [way, label])) !== undefined,
        );
      });
    }
  }

  for (const [key, field] of Object.entries(spec.filters)) {
    let related: Related | undefined;
    add(
      `filters by ${key}`,
      1,
      async (list, records, { context, driver }) => {
        const record = records[0] as RecordValues;
        const value = await optionFor(spec, key, field.def, record, related, context);
        const filter = formSpec({ name: `${spec.name} filter`, fields: { [key]: field } });
        const form = await openForm(driver, filter, {
          api: context.api as never,
          platform: list.platform,
          timeout: list.timeout,
          values: { [key]: value },
        });
        await form.fill();
        const column = spec.columns.find((c) => c.key === key);
        if (column) {
          const expected = await shownFor(column, record, context);
          await list.until(
            `every row's ${key} is ${show(expected)} (rows are read by the identifier row-<id>)`,
            async () => {
              const rows = await list.rows();
              return (
                rows.length > 0 && rows.every((row) => holds(row.parts[key] ?? row.text, expected))
              );
            },
          );
        }
        await list.rowOf(record);
      },
      (made) => {
        related = made[key];
      },
    );
  }

  const { detail } = options;
  if (detail) {
    add("opens a record's detail screen", 1, async (list, [record], { context }) => {
      const row = await rowOf(list, record as RecordValues);
      const id = record?.[spec.resource.idField ?? "id"] as string | number;
      const read = (await context.client(spec.resource).retrieve(id, { expect: 200 }))
        .body as RecordValues;
      await row.click();
      await expectValues(list.driver, detail, read, context, list.platform, list.timeout);
      // The row shows some of the values too: the list must be gone.
      await list.until("tapping a row leaves the list", async () =>
        (await list.rows()).every((shown) => shown.id !== String(id)),
      );
    });
  }

  const del = spec.delete;
  if (del) {
    const press = async (list: ListScreen, record: RecordValues) => {
      const row = await rowOf(list, record);
      if (options.reveal === "long-press") {
        // React Native takes a press as long after 500 ms, about what Appium holds one for.
        await list.driver.execute("mobile: longClickGesture", {
          elementId: row.elementId,
          duration: 1000,
        });
      } else if (options.reveal) {
        const direction = options.reveal === "swipe-left" ? "left" : "right";
        await list.driver.execute("mobile: swipeGesture", {
          elementId: row.elementId,
          direction,
          percent: 0.75,
        });
      }
      if (spec.rowMenu) await list.tap(spec.rowMenu, "rowMenu", row);
      await list.tap(del.locate, "delete", options.reveal ? undefined : row);
      if (del.confirm && !anyDialog(del.confirm.within)) {
        const ways = del.confirm.within.map((l, i) => wayOf(l, list.platform, `confirm[${i}]`));
        await find(list.driver, ways, `${spec.name} › the confirm dialog`, list.timeout);
      }
    };
    const answer = (list: ListScreen, name: string | RegExp) =>
      list.tap([{ role: "button", name }], `the dialog's ${show(name)}`);
    const status = async (record: RecordValues, context: CaseContext) => {
      const id = record[spec.resource.idField ?? "id"] as string | number;
      return (await context.client(spec.resource).retrieve(id, { expect: [200, 404, 410] })).status;
    };
    add("deletes a record after confirming", 1, async (list, [made], { context, driver }) => {
      const record = made as RecordValues;
      await press(list, record);
      if (del.confirm) await answer(list, del.confirm.confirm);
      if (del.success) {
        for (const sign of signsOf(driver, del.success, list.platform)) {
          await waitFor(sign, del.success.timeout ?? list.timeout);
        }
      }
      await list.until(
        "the deleted record's row goes away",
        async () => !(await list.shows(record)),
      );
      // The list is out of sight while the dialog closes, and an app may hide the row before its
      // request is answered: the API gets the same time to say the record is gone.
      const deadline = Date.now() + list.timeout;
      while ((await status(record, context)) === 200) {
        if (Date.now() >= deadline) {
          throw new FormError(
            `${spec.name}: the row went away, but the record can still be read through the API.`,
          );
        }
        await sleep(250);
      }
      await list.until("the deleted record's row stays away", async () => {
        return !(await list.shows(record));
      });
    });
    const { confirm } = del;
    if (confirm) {
      add("keeps a record when deleting is cancelled", 1, async (list, [made], { context }) => {
        const record = made as RecordValues;
        await press(list, record);
        await answer(list, confirm.cancel);
        await list.until("the record's row stays", () => list.shows(record));
        if ((await status(record, context)) !== 200) {
          throw new FormError(`${spec.name}: cancelling deleted the record.`);
        }
      });
    }
  }

  if (a11y) {
    add(A11Y_CASE, 1, async (list, [record]) => {
      await rowOf(list, record as RecordValues);
      const scroll = scroller(list.driver, list.platform);
      await expectAccessible(list.driver, a11y, spec.name, scroll);
    });
  }
  return suite(title, withSkips(cases, options.skip, where), {
    serial: true,
    ...(options.tags && { tags: options.tags }),
  });
}

/** Whether a row on the screen is a record's. */
function isOf(spec: TableSpec, record: RecordValues) {
  const id = String(record[spec.resource.idField ?? "id"]);
  return (row: { readonly id: string }) => row.id === id;
}

async function namedAll(list: ListScreen, text: TextMatch): Promise<WebdriverIO.Element[]> {
  const found: WebdriverIO.Element[] = [];
  for (const selector of byName(text, list.platform)) {
    found.push(...Array.from(await list.driver.$$(selector)));
  }
  return found;
}

/** What a choice is on a phone: found by the text it shows, not by a value. */
const CHOICES = new Set(["select", "radio", "multiselect"]);

/** A record made for another, as `build` reports it. */
interface Related {
  readonly resource: Resource;
  readonly id: string | number;
}

/** What a filter picks for a record: its related record's label, the text its row shows, or its value. */
async function optionFor(
  spec: TableSpec,
  key: string,
  { kind, optionLabel }: FieldDef,
  record: RecordValues,
  related: Related | undefined,
  context: CaseContext,
): Promise<FieldValue> {
  if (optionLabel) {
    if (!related) {
      throw new FormError(
        `${spec.name} › filters.${key}: optionLabel needs the related record, and ${key} is not one of the resource's dependsOn.`,
      );
    }
    const read = await context.client(related.resource).retrieve(related.id, { expect: 200 });
    return optionLabel(read.body as RecordValues) as FieldValue;
  }
  if (!CHOICES.has(kind)) return record[key] as FieldValue;
  const column = spec.columns.find((c) => c.key === key);
  const shown = column && (await shownFor(column, record, context));
  const text = typeof shown === "string" ? shown : String(record[key]);
  return kind === "multiselect" ? [text] : text;
}

/**
 * A detail screen's case, on a record made through the API and opened by the deep link: **shows a
 * record's values**, each found by the identifier of its key, its `locate`, or the text beside or
 * below its label.
 *
 * @example
 * register([detailSuite(categoryDetail, { app, link: "demo://app" })]);
 */
export function detailSuite(spec: DetailSpec, options: ScreenSuiteOptions): TestSuite {
  const where = `detailSuite(${spec.name})`;
  checkOptions(where, options, SCREEN_KEYS);
  if (spec.readyResponse !== undefined) {
    throw new UnsupportedError(
      `${where}: readyResponse: Appium does not see the app's requests; use ready.`,
    );
  }
  if (options.link === undefined && options.beforeOpen === undefined) {
    throw new TypeError(
      `${where}: a detail screen opens by a deep link; give it a link, such as { link: "myapp://app" }, or go to it in beforeOpen.`,
    );
  }
  const a11y = a11yOptions(options.a11y, where);
  const title = options.title ?? spec.name;
  const add = (name: string, run: (record: RecordValues, run: Run) => Promise<void>) =>
    testCase(
      name,
      saving(options, title, name, async (context, seen) => {
        const created = (await context.create(spec.resource)) as RecordValues;
        const id = created[spec.resource.idField ?? "id"] as string | number;
        const record = (await context.client(spec.resource).retrieve(id, { expect: 200 }))
          .body as RecordValues;
        await run(record, await start(spec, options, context, seen, record));
      }),
    );
  const values = (record: RecordValues, { driver, context, platform, timeout }: Run) =>
    expectValues(driver, spec, record, context, platform, timeout);
  const cases = [add("shows a record's values", values)];
  if (a11y) {
    cases.push(
      add(A11Y_CASE, async (record, run) => {
        await values(record, run);
        const scroll = scroller(run.driver, run.platform);
        await expectAccessible(run.driver, a11y, spec.name, scroll);
      }),
    );
  }
  return suite(title, withSkips(cases, options.skip, where), {
    serial: true,
    ...(options.tags && { tags: options.tags }),
  });
}
