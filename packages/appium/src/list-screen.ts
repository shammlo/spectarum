import type { CaseContext } from "@spectarum/core";
import type {
  ColumnDef,
  DetailSpec,
  DetailValueDef,
  Locate,
  LocateFn,
  RecordValues,
  TableSpec,
} from "@spectarum/ui";
import { namePattern } from "@spectarum/ui/internal";
import { scroller } from "./driver.js";
import { FormError, show, sleep } from "./errors.js";
import { textOf } from "./field-errors.js";
import {
  classOf,
  find,
  focus,
  hideKeyboard,
  isShown,
  query,
  type Rect,
  rectOf,
  selectorWay,
  type Way,
  wayOf,
} from "./find.js";
import { parseTree, type ScreenNode } from "./screen.js";
import {
  byId,
  byName,
  byText,
  clickable,
  editable,
  type Platform,
  type TextMatch,
} from "./selectors.js";

/** The classes of a text field, which holds the text searched for and is never a row. */
const EDITABLE_CLASSES = new Set([
  "android.widget.EditText",
  "XCUIElementTypeTextField",
  "XCUIElementTypeSearchField",
]);

/** How long to wait for rows, controls and values, unless the spec says. */
export const TIMEOUT = 20_000;

/** The identifier of a record's row: `"row-12"`. */
export const rowId = (id: string | number) => `row-${id}`;

/** The text a list or a detail screen shows for a record's value. */
export async function shownFor(
  column: ColumnDef,
  record: RecordValues,
  context: CaseContext,
): Promise<TextMatch> {
  if (!column.text) return String(record[column.key] ?? "");
  return column.text(record, {
    async retrieve(resource, id) {
      return (await context.client(resource).retrieve(id, { expect: 200 })).body as RecordValues;
    },
  });
}

/** Whether a text holds a value: a string as it is, whole words, or a pattern. */
export function holds(text: string, value: TextMatch): boolean {
  if (typeof value !== "string") {
    value.lastIndex = 0;
    return value.test(text);
  }
  if (value.trim() === "") return true;
  const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "Active" is not in "Inactive", nor 12 in 120.
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(text);
}

/** Every text inside a view, in order. */
function textsIn(node: ScreenNode): string[] {
  const own = [node.text, node.description].map((t) => t.trim()).filter((t) => t !== "");
  return [...own, ...node.children.flatMap(textsIn)];
}

function* walk(nodes: readonly ScreenNode[]): Generator<ScreenNode> {
  for (const node of nodes) {
    yield node;
    yield* walk(node.children);
  }
}

const plainId = (id: string) => id.replace(/^.*:id\//, "");

/** A row on the screen: its record's id, and the text it shows, whole and by identifier. */
export interface ShownRow {
  readonly id: string;
  readonly text: string;
  /** The text of the parts of the row that have an identifier: `{ name: "Books" }`. */
  readonly parts: Readonly<Record<string, string>>;
}

/**
 * The rows with an identifier (`row-<id>`) in a page source. React Native flattens a row's layout,
 * which leaves the row itself empty and its parts beside it: those within its box are then its own.
 */
export function rowsIn(source: string): ShownRow[] {
  const rows: ShownRow[] = [];
  const nodes = [...walk(parseTree(source))];
  for (const node of nodes) {
    // A native view may carry its identifier as its content description.
    const id = [plainId(node.id), node.description].find((name) => /^row-\S+$/.test(name));
    if (!id || rows.some((row) => row.id === id.slice(4))) continue;
    const within =
      node.children.length > 0
        ? node.children
        : nodes.filter((other) => other !== node && contains(node.rect, other.rect));
    const parts: Record<string, string> = {};
    for (const child of walk(within)) {
      const name = plainId(child.id);
      if (name) parts[name] = textsIn(child).join("\n");
    }
    const text = [...textsIn(node), ...within.flatMap(textsIn)].filter((t) => t !== id);
    rows.push({ id: id.slice(4), text: text.join("\n"), parts });
  }
  return rows;
}

/** A list on the screen: finds a record's row, searches, and taps what is in a row. */
export class ListScreen {
  readonly timeout: number;

  constructor(
    readonly driver: WebdriverIO.Browser,
    readonly spec: TableSpec,
    readonly platform: Platform,
    timeout: number | undefined,
  ) {
    this.timeout = spec.timeout ?? timeout ?? TIMEOUT;
  }

  /** How a record's row is found: its identifier, else the row around the text of its `row` field. */
  private rowWays(record: RecordValues): readonly Way[] {
    const id = record[this.spec.resource.idField ?? "id"] as string | number;
    const value = String(record[this.spec.row]);
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`,
    );
    return [
      selectorWay(`id ${show(rowId(id))}`, byId(rowId(id), this.platform)),
      this.around(selectorWay(`text ${show(value)}`, byName(pattern, this.platform))),
    ];
  }

  /** The smallest view that can be tapped around what a way finds, else what it finds. */
  private around(way: Way): Way {
    return {
      how: `the row around ${way.how}`,
      all: async (scope) => {
        let text: WebdriverIO.Element | undefined;
        for (const element of await way.all(scope)) {
          // The search box holds the text searched for: it is no row.
          if (EDITABLE_CLASSES.has(await classOf(element, this.platform))) continue;
          text = element;
          break;
        }
        const box = text && (await rectOf(text));
        if (!text || !box) return [];
        let best: { element: WebdriverIO.Element; area: number } | undefined;
        for (const element of await query(scope, clickable(this.platform))) {
          const rect = await rectOf(element);
          if (!rect || !contains(rect, box)) continue;
          const area = rect.width * rect.height;
          if (!best || area < best.area) best = { element, area };
        }
        return [best?.element ?? text];
      },
    };
  }

  /** A record's row, scrolled to; fails with every way it tried. */
  async rowOf(record: RecordValues): Promise<WebdriverIO.Element> {
    const { element } = await find(
      this.driver,
      this.rowWays(record),
      `${this.spec.name} › the row of ${show(record[this.spec.row])}`,
      this.timeout,
      scroller(this.driver, this.platform),
    );
    return element;
  }

  /** Whether a record's row is on the screen now. */
  async shows(record: RecordValues): Promise<boolean> {
    for (const way of this.rowWays(record)) {
      for (const element of await way.all(this.driver)) if (await isShown(element)) return true;
    }
    return false;
  }

  /** The rows on the screen that have an identifier. */
  async rows(): Promise<ShownRow[]> {
    return rowsIn(await this.driver.getPageSource());
  }

  /**
   * Every text of a row: its own, those inside it, and those of the views within its box. React
   * Native flattens a row's layout, so its texts can be the row's siblings in the page source,
   * where no search inside the row finds them.
   */
  async textOf(row: WebdriverIO.Element): Promise<string> {
    const texts = [await textOf(row)];
    const box = await rectOf(row);
    if (box) {
      try {
        const walk = (nodes: readonly ScreenNode[]) => {
          for (const node of nodes) {
            if (contains(box, node.rect)) {
              for (const text of [node.text, node.description]) if (text.trim()) texts.push(text);
            }
            walk(node.children);
          }
        };
        walk(parseTree(await this.driver.getPageSource()));
      } catch {
        // No page source: the searches inside the row below still read what they can.
      }
    }
    for (const inside of await query(
      row,
      'android=new UiSelector().descriptionMatches("(?s).+")',
    )) {
      texts.push(await textOf(inside));
    }
    for (const inside of await query(row, byText(/\S/, this.platform))) {
      texts.push(await textOf(inside));
    }
    return texts.join("\n");
  }

  /** Types into the search box, and presses the keyboard's search key for a list that waits for it. */
  async search(term: string): Promise<void> {
    if (!this.spec.search) throw new FormError(`${this.spec.name}: the list has no search box.`);
    const { element } = await find(
      this.driver,
      this.searchWays(this.spec.search),
      `${this.spec.name} › search`,
      this.timeout,
      scroller(this.driver, this.platform, "up"),
    );
    await element.click();
    // A search bar may open its text field only once tapped, or hold it inside.
    let box = element;
    if (!EDITABLE_CLASSES.has(await classOf(element, this.platform))) {
      const [inside] = await query(element, editable(this.platform));
      box = inside ?? (await query(this.driver, editable(this.platform)))[0] ?? element;
    }
    await focus(this.driver, box);
    await box.setValue(term);
    if (this.platform === "android") {
      await this.driver
        .execute("mobile: performEditorAction", { action: "search" })
        .catch(() => {});
    }
    await hideKeyboard(this.driver);
  }

  private searchWays(locates: readonly (Locate | LocateFn)[]): readonly Way[] {
    const [only] = locates;
    const standard =
      locates.length === 1 &&
      typeof only === "object" &&
      "role" in only &&
      only.role === "searchbox" &&
      only.name === undefined;
    if (!standard) {
      return locates.map((locate, i) => wayOf(locate, this.platform, `search[${i}]`));
    }
    return [
      selectorWay('id "search"', byId("search", this.platform)),
      selectorWay(
        "a text field or button that says Search",
        byName(/^\s*search\b/i, this.platform),
      ),
    ];
  }

  /** Waits for a check to hold, as the list loads or is drawn again. */
  async until(what: string, check: () => Promise<boolean>): Promise<void> {
    const deadline = Date.now() + this.timeout;
    for (;;) {
      if (await check()) return;
      if (Date.now() >= deadline) {
        const rows = await this.rows();
        const seen = rows.map((r) => `  - ${r.id}: ${show(r.text)}`).join("\n");
        throw new FormError(
          `${this.spec.name}: ${what}, not after ${this.timeout} ms.${seen ? ` Rows shown:\n${seen}` : ""}`,
        );
      }
      await sleep(250);
    }
  }

  /** Taps a button by its locates: inside the row, else anywhere, as a menu or a swiped row shows it. */
  async tap(
    locates: readonly (Locate | LocateFn)[],
    what: string,
    row?: WebdriverIO.Element,
  ): Promise<void> {
    const ways = locates.map((locate, i) => buttonWay(locate, this.platform, `${what}[${i}]`));
    if (row) {
      for (const way of ways) {
        for (const element of await way.all(row)) {
          if (!(await isShown(element))) continue;
          await element.click();
          return;
        }
      }
    }
    const { element } = await find(this.driver, ways, `${this.spec.name} › ${what}`, this.timeout);
    await element.click();
  }
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}

/**
 * A button on a phone. By a name, the whole text must read like it, so "Delete" is not the title
 * "Delete this category?", and one that can be tapped comes before a text that cannot.
 */
export function buttonWay(locate: Locate | LocateFn, platform: Platform, at: string): Way {
  if (
    typeof locate !== "object" ||
    !("role" in locate) ||
    (locate.role !== "button" && locate.role !== "menuitem") ||
    locate.name === undefined
  ) {
    return wayOf(locate, platform, at);
  }
  const { name } = locate;
  const pattern = typeof name === "string" ? namePattern(name) : name;
  const way = selectorWay(`button ${show(name)}`, byName(pattern, platform));
  return {
    how: way.how,
    async all(scope) {
      const found = await way.all(scope);
      if (platform !== "android") return found;
      const tappable: WebdriverIO.Element[] = [];
      for (const element of found) {
        const can = await element.getAttribute("clickable").catch(() => null);
        if (can === "true") tappable.push(element);
      }
      return tappable.length > 0 ? tappable : found;
    },
  };
}

/**
 * The text a detail screen shows for a value: at its `locate`, else the element with the id of its
 * key, else the text beside or below its label. `undefined` while it does not show.
 */
export async function detailText(
  driver: WebdriverIO.Browser,
  value: DetailValueDef,
  platform: Platform,
): Promise<string | undefined> {
  const ways = value.locate
    ? value.locate.map((locate, i) => wayOf(locate, platform, `values.${value.key}.locate[${i}]`))
    : [selectorWay(`id ${show(value.key)}`, byId(value.key, platform))];
  for (const way of ways) {
    for (const element of await way.all(driver)) {
      if (!(await isShown(element))) continue;
      const texts = [await textOf(element, [value.key])];
      for (const inside of await query(element, byText(/\S/, platform))) {
        texts.push(await textOf(inside));
      }
      return texts.filter((t) => t !== "").join("\n");
    }
  }
  if (value.locate) return undefined;
  return besideLabel(await driver.getPageSource(), value.label);
}

/** The text beside a label (`Name   Books`), below it, or in one text with it (`Name: Books`). */
export function besideLabel(source: string, label: TextMatch): string | undefined {
  const texts = [...walk(parseTree(source))]
    .map((node) => ({ text: (node.text || node.description).trim(), rect: node.rect }))
    .filter(({ text }) => text !== "");
  const isLabel = (text: string) =>
    typeof label === "string"
      ? text.replace(/\s*:$/, "").toLowerCase() === label.trim().toLowerCase()
      : label.test(text);
  if (typeof label === "string") {
    const escaped = label.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const { text } of texts) {
      const joined = new RegExp(`^${escaped}\\s*[:\\n]\\s*(\\S[\\s\\S]*)$`, "i").exec(text);
      if (joined) return joined[1];
    }
  }
  const at = texts.find(({ text }) => isLabel(text));
  if (!at) return undefined;
  const { rect } = at;
  const others = texts.filter((t) => t !== at && !isLabel(t.text));
  const beside = others
    .filter(({ rect: r }) => {
      const middle = r.y + r.height / 2;
      return r.x >= rect.x + rect.width && middle > rect.y && middle < rect.y + rect.height;
    })
    .sort((a, b) => a.rect.x - b.rect.x);
  const below = others
    .filter(
      ({ rect: r }) =>
        r.y >= rect.y + rect.height && r.x < rect.x + rect.width && r.x + r.width > rect.x,
    )
    .sort((a, b) => a.rect.y - b.rect.y);
  return (beside[0] ?? below[0])?.text;
}

/** Waits for every value of a detail screen, scrolling to those further down. */
export async function expectValues(
  driver: WebdriverIO.Browser,
  spec: DetailSpec,
  record: RecordValues,
  context: CaseContext,
  platform: Platform,
  timeout: number,
): Promise<void> {
  for (const value of spec.values) {
    const expected = await shownFor(value, record, context);
    const scroll = scroller(driver, platform);
    const deadline = Date.now() + (spec.timeout ?? timeout);
    let shown: string | undefined;
    for (let look = 0; ; look++) {
      shown = await detailText(driver, value, platform);
      if (shown !== undefined && holds(shown, expected)) break;
      if (Date.now() >= deadline) {
        throw new FormError(
          `${spec.name} › ${value.key}: expected ${show(expected)}, ${shown === undefined ? `found neither the id ${show(value.key)} nor a text by its label ${show(value.label)}` : `it shows ${show(shown)}`}.`,
        );
      }
      if (shown !== undefined || look < 2 || !(await scroll())) await sleep(250);
    }
  }
}
