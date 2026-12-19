import type { Context } from "hono";
import { ApiError, type FieldError, validationError } from "./errors.ts";
import { isDate } from "./validate.ts";

export interface FilterSpec {
  readonly type: "string" | "integer";
  readonly choices?: readonly string[];
}

export interface ListConfig<T> {
  readonly search: readonly (keyof T & string)[];
  readonly ordering: readonly (keyof T & string)[];
  readonly filters: Readonly<Partial<Record<keyof T & string, FilterSpec>>>;
  /** A leading `-` sorts newest first: `-id`. */
  readonly defaultOrdering: (keyof T & string) | `-${keyof T & string}`;
  /**
   * A timestamp field the list narrows by day: `created_after` and `created_before` (both
   * `YYYY-MM-DD`, both days included).
   */
  readonly dateRange?: keyof T & string;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * Paginated list with search, ordering and exact-match filters, plus a metadata
 * document advertising them. Unknown ordering fields or invalid filter values are
 * rejected with 422, so filter smoke tests have something real to verify.
 */
export function paginate<T extends object>(c: Context, rows: Iterable<T>, config: ListConfig<T>) {
  const query = c.req.query();
  let items = [...rows];

  const search = query.search?.trim().toLowerCase();
  if (search) {
    items = items.filter((item) =>
      config.search.some((field) =>
        String(item[field] ?? "")
          .toLowerCase()
          .includes(search),
      ),
    );
  }

  const filterErrors: FieldError[] = [];
  for (const [field, spec] of Object.entries(config.filters) as [string, FilterSpec][]) {
    const raw = query[field];
    if (raw === undefined || raw === "") continue;
    if (spec.type === "integer" && !/^\d+$/.test(raw)) {
      filterErrors.push({
        path: [field],
        code: "not_an_integer" as const,
        message: "A valid integer is required.",
      });
      continue;
    }
    if (spec.choices && !spec.choices.includes(raw)) {
      filterErrors.push({
        path: [field],
        code: "invalid_choice" as const,
        message: `Select a valid choice. ${raw} is not one of the available choices.`,
      });
      continue;
    }
    const expected = spec.type === "integer" ? Number(raw) : raw;
    items = items.filter((item) => (item as Record<string, unknown>)[field] === expected);
  }

  if (config.dateRange) {
    const field = config.dateRange;
    for (const [param, keep] of [
      ["created_after", (day: string, bound: string) => day >= bound],
      ["created_before", (day: string, bound: string) => day <= bound],
    ] as const) {
      const bound = query[param]?.trim();
      if (!bound) continue;
      if (!isDate(bound)) {
        filterErrors.push({
          path: [param],
          code: "invalid" as const,
          message: "Enter a valid date: YYYY-MM-DD.",
        });
        continue;
      }
      items = items.filter((item) => keep(String(item[field]).slice(0, 10), bound));
    }
  }

  const orderingParam = query.ordering?.trim() || config.defaultOrdering;
  const descending = orderingParam.startsWith("-");
  const orderField = orderingParam.replace(/^-/, "");
  if (!(config.ordering as readonly string[]).includes(orderField)) {
    filterErrors.push({
      path: ["ordering"],
      code: "invalid_choice" as const,
      message: `Ordering by "${orderField}" is not supported. Use one of: ${config.ordering.join(", ")}.`,
    });
  }
  if (filterErrors.length > 0) throw validationError(filterErrors);

  items.sort((a, b) => {
    const x = (a as Record<string, unknown>)[orderField] as string | number;
    const y = (b as Record<string, unknown>)[orderField] as string | number;
    const result = x < y ? -1 : x > y ? 1 : 0;
    return descending ? -result : result;
  });

  const pageSize = clampInt(query.page_size, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const page = query.page === undefined ? 1 : Number(query.page);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  if (!Number.isInteger(page) || page < 1 || page > totalPages) {
    throw new ApiError(404, "Invalid page.", "invalid_page");
  }

  return {
    data: items.slice((page - 1) * pageSize, page * pageSize),
    meta: { page, page_size: pageSize, total: items.length, total_pages: totalPages },
  };
}

/** Metadata document consumed by data-table filter tests. */
export function listMeta<T>(config: ListConfig<T>) {
  return {
    data: {
      search: config.search,
      ordering: config.ordering,
      filters: config.filters,
      ...(config.dateRange && { date_range: ["created_after", "created_before"] }),
      default_ordering: config.defaultOrdering,
      page_size: { default: DEFAULT_PAGE_SIZE, max: MAX_PAGE_SIZE },
    },
  };
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = raw === undefined ? fallback : Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}
