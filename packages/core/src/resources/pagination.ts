import { valueAt } from "../util/value-at.js";

/** How a list asks for its pages. */
export type PaginationStyle =
  /** `?page=2&page_size=20`. */
  | "page"
  /** `?offset=40&limit=20`. */
  | "offset"
  /** `?cursor=abc&limit=20`, the next cursor read from each response. */
  | "cursor";

/** Where a value is in a list response as the API sends it: a dotted path, or a function. */
export type ResponseLocator = string | ((body: unknown) => unknown);

/** How a list pages, and where the next page, the previous page and the total are in its response. */
export interface PaginationOptions {
  /** Defaults to `"page"`. */
  readonly style?: PaginationStyle;
  /**
   * Where the next page is in the response: a cursor, a page number or offset, or a link
   * (`links.next`, `"/products?cursor=abc"`, whose query is sent as is). Empty or `null` means
   * the last page. Required for `"cursor"`, which looks at `next_cursor`, `nextCursor`,
   * `meta.next_cursor`, `links.next` and `next` when it is left out. Stated, it is also checked:
   * a first page with more after it has one, the last page has none.
   */
  readonly next?: ResponseLocator;
  /** Where the previous page is; stated, a first page must have none, and a second page one. */
  readonly prev?: ResponseLocator;
  /** Where the number of rows across every page is: `"count"`, `"meta.total"`. Stated, it is checked. */
  readonly total?: ResponseLocator;
  /** The most rows the API puts on one page. Stated, a request for one more is checked. */
  readonly maxSize?: number;
  /**
   * Where the page's size is: `"meta.page_size"`. Read by the `maxSize` check, which otherwise needs
   * more than `maxSize` rows in the table to tell a held page from a short table.
   */
  readonly size?: ResponseLocator;
}

/** `true` (pages by number), a style, or its options. */
export type Pagination = boolean | PaginationStyle | PaginationOptions;

/** The query parameter names pagination uses. */
export interface PaginationParams {
  /** The page number's parameter: `page` by default. */
  readonly page?: string;
  /** The page size's parameter: `page_size` by default. */
  readonly pageSize?: string;
  /** The offset's parameter: `offset` by default. */
  readonly offset?: string;
  /** The limit's parameter: `limit` by default. */
  readonly limit?: string;
  /** The cursor's parameter: `cursor` by default. */
  readonly cursor?: string;
}

type Query = Record<string, string | number | boolean>;

/** How to walk a list page by page, with every default filled in. */
export interface Paging {
  /** How the list asks for its pages. */
  readonly style: PaginationStyle;
  /** Whether the response says where the next page is (a stated or a cursor's `next`). */
  readonly linked: boolean;
  /** The query parameters that only paging uses: left out of a link's query when it is read. */
  readonly params: readonly string[];
  /** The query that asks for the first page of `size` rows. */
  first(size: number): Query;
  /** The query for the page after `query`, or `undefined` when `raw` says it was the last. */
  after(query: Readonly<Query>, raw: unknown): Query | undefined;
  /** The response's next page (cursor, number or link), when the list says where it is. */
  nextOf(raw: unknown): unknown;
  /** The response's previous page, when `prev` is stated. */
  prevOf(raw: unknown): unknown;
  /** The response's total, when `total` is stated. */
  totalOf(raw: unknown): unknown;
  /** The response's page size, when `size` is stated. */
  sizeOf(raw: unknown): unknown;
  /** The most rows a page holds, when stated. */
  readonly maxSize: number | undefined;
  /** Which of `next`, `prev` and `total` were stated, and so are checked. */
  readonly states: {
    readonly next: boolean;
    readonly prev: boolean;
    readonly total: boolean;
    readonly size: boolean;
  };
}

const STYLES = new Set<string>(["page", "offset", "cursor"]);
const OPTION_KEYS = new Set(["style", "next", "prev", "total", "maxSize", "size"]);

/** Where a cursor list's next cursor usually is, when `next` is not stated. */
const CURSOR_PATHS = [
  "next_cursor",
  "nextCursor",
  "meta.next_cursor",
  "meta.nextCursor",
  "pagination.next_cursor",
  "pagination.nextCursor",
  "links.next",
  "next",
];

/** Why `pagination` is not one, or `undefined` when it is. */
export function paginationProblem(pagination: unknown): string | undefined {
  if (pagination === undefined || typeof pagination === "boolean") return undefined;
  if (typeof pagination === "string") {
    return STYLES.has(pagination)
      ? undefined
      : `pagination must be true, "page", "offset", "cursor" or { style, next, prev, total, maxSize, size }, got ${JSON.stringify(pagination)}`;
  }
  if (typeof pagination !== "object" || pagination === null) {
    return "pagination must be true, a style or { style, next, prev, total, maxSize, size }";
  }
  for (const [key, value] of Object.entries(pagination)) {
    if (!OPTION_KEYS.has(key))
      return `pagination.${key}: unknown option (expected one of: style, next, prev, total, maxSize, size)`;
    if (key === "style" && !STYLES.has(String(value))) {
      return `pagination.style must be "page", "offset" or "cursor", got ${JSON.stringify(value)}`;
    }
    if (key === "maxSize") {
      if (Number.isInteger(value) && Number(value) > 0) continue;
      return `pagination.maxSize must be a whole number above 0, got ${JSON.stringify(value)}`;
    }
    if (key !== "style" && typeof value !== "string" && typeof value !== "function") {
      return `pagination.${key} must be a dotted path or a function`;
    }
  }
  return undefined;
}

/** How a list with this `pagination` is paged, or `undefined` when it has no pages. */
export function pagingOf(
  pagination: Pagination | undefined,
  params: PaginationParams = {},
): Paging | undefined {
  if (pagination === undefined || pagination === false) return undefined;
  const options: PaginationOptions =
    pagination === true ? {} : typeof pagination === "string" ? { style: pagination } : pagination;
  const style = options.style ?? "page";
  const names = {
    page: params.page ?? "page",
    pageSize: params.pageSize ?? "page_size",
    offset: params.offset ?? "offset",
    limit: params.limit ?? "limit",
    cursor: params.cursor ?? "cursor",
  };
  const position = style === "page" ? names.page : style === "offset" ? names.offset : names.cursor;
  const size = style === "page" ? names.pageSize : names.limit;
  const read = (
    locator: ResponseLocator | undefined,
    raw: unknown,
    defaults?: readonly string[],
  ) => {
    if (typeof locator === "function") return locator(raw);
    if (typeof locator === "string") return valueAt(raw, locator);
    for (const path of defaults ?? []) {
      const value = valueAt(raw, path);
      if (value !== undefined) return value;
    }
    return undefined;
  };
  const nextOf = (raw: unknown) =>
    read(options.next, raw, style === "cursor" ? CURSOR_PATHS : undefined);
  const linked = options.next !== undefined || style === "cursor";

  return {
    style,
    linked,
    params: [position, size],
    first: (rows) =>
      style === "cursor"
        ? { [size]: rows }
        : { [position]: style === "page" ? 1 : 0, [size]: rows },
    after(query, raw) {
      if (linked) {
        const next = nextOf(raw);
        if (next === undefined || next === null || next === "" || next === false) return undefined;
        const link = linkQuery(next);
        if (link) return { ...withoutPaging(query, [position]), ...link };
        if (typeof next !== "string" && typeof next !== "number") return undefined;
        return { ...query, [position]: next };
      }
      if (style === "page") return { ...query, [position]: Number(query[position] ?? 1) + 1 };
      return { ...query, [position]: Number(query[position] ?? 0) + Number(query[size] ?? 0) };
    },
    nextOf,
    prevOf: (raw) => read(options.prev, raw),
    totalOf: (raw) => read(options.total, raw),
    sizeOf: (raw) => read(options.size, raw),
    maxSize: options.maxSize,
    states: {
      next: options.next !== undefined,
      prev: options.prev !== undefined,
      total: options.total !== undefined,
      size: options.size !== undefined,
    },
  };
}

/** A link's query (`https://api/x?cursor=b&limit=2`, `/x?page=3`, `?page=3`), or `undefined`. */
export function linkQuery(value: unknown): Query | undefined {
  if (typeof value !== "string" || !/^(https?:\/\/|\/|\?)/i.test(value)) return undefined;
  const url = new URL(value, "http://link.invalid/");
  return Object.fromEntries(url.searchParams.entries());
}

function withoutPaging(query: Readonly<Query>, names: readonly string[]): Query {
  return Object.fromEntries(Object.entries(query).filter(([key]) => !names.includes(key)));
}

/** Whether a page's `next` (or `prev`) says there is one. */
export function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "" && value !== false;
}
