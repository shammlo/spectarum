import type { HttpResponse } from "../http/response.js";
import type { CallOptions, ItemOf } from "../resources/client.js";
import { pagingOf, present } from "../resources/pagination.js";
import type {
  DependsOn,
  FilterKind,
  Resource,
  ResourceDefinition,
  TableOptions,
} from "../resources/resource.js";
import {
  baseQuery,
  between,
  boundOf,
  conditions,
  contains,
  describeQuery,
  enumOf,
  type Filter,
  orderingOnWire,
  outOfOrder,
  type Rows,
  readMeta,
  recordValue,
  rowValue,
  same,
  statedFeatures,
} from "./list-support.js";
import { type CaseContext, type NodeOptions, type PlanNode, testCase } from "./plan.js";
import {
  type AnyRecord,
  CLIENT_ERRORS,
  fieldOf,
  idField,
  loose,
  nameOf,
  OK,
  resolveTarget,
  statusList,
  tagged,
} from "./shared.js";

/** The most pages "counts its rows in its total" reads. */
const MAX_COUNTED_PAGES = 20;

/** How many times a check reads a page again when other tests changed the table meanwhile. */
const STABLE_READS = 5;

/** What a list suite checks; each needs what the resource's `list` says it can do. */
export type ListCheck =
  /** The record is in the list (found on page 1 by searching for it). */
  | "includes"
  /** Searching for a record's own value of each search field finds it. */
  | "search"
  /** Each filter returns only matching rows, and the record when it matches. */
  | "filters"
  /** Each ordering field, ascending and descending. */
  | "ordering"
  /** The order without an `ordering` parameter. */
  | "default-ordering"
  /** Pages 1 and 2 hold different rows; a page holds no more than its size; next and prev. */
  | "pagination"
  /** The stated total counts every row of every page; the last page has no next. */
  | "pagination-meta"
  /** Asked for more rows than the stated `maxSize`, a page is refused or holds no more than it. */
  | "page-size"
  /** An unknown ordering, a filter value of the wrong type and a page past the end are rejected. */
  | "rejects"
  /** Search, filters and ordering in one request. */
  | "combined";

const CHECKS: readonly ListCheck[] = [
  "includes",
  "search",
  "filters",
  "ordering",
  "default-ordering",
  "pagination",
  "pagination-meta",
  "page-size",
  "rejects",
  "combined",
];

/** How `crudSuite` tests `list` or `table`: the record it looks for, and which checks run. */
export interface ListCases<TDef extends ResourceDefinition> extends NodeOptions {
  /**
   * Added on top of the resource's and the list's `dependsOn` for these tests: a nested list's
   * parent, or `id`, the record "includes" looks for (default: a new one).
   */
  readonly dependsOn?: DependsOn;
  /** Only these checks. Defaults to every check the resource's `list` supports. */
  readonly checks?: readonly ListCheck[];
  /** Every check but these. */
  readonly except?: readonly ListCheck[];
  /**
   * Query that brings a record onto the first page. Defaults to searching for its value of the
   * first search field; give one when the list has no search: `(record) => ({ sku: record.sku })`.
   */
  readonly query?: (record: ItemOf<TDef>) => CallOptions["query"];
  /** `false` leaves out "includes the record". */
  readonly valid?: false;
}

/**
 * The cases of a list or of the data table: "includes the record", then the search, filters,
 * ordering and pages the resource states for it.
 */
export function listCases<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  settings: ListCases<TDef>,
  operation: "list" | "table" = "table",
): PlanNode[] {
  const name = nameOf(resource);
  const options = (resource.operations[operation]?.options ?? {}) as TableOptions;
  const stated = statedFeatures(options);
  const meta = options.meta;
  const param = {
    search: options.params?.search ?? "search",
    ordering: options.params?.ordering ?? "ordering",
    ...(options.params?.direction !== undefined && { direction: options.params.direction }),
    ...(options.params?.directions !== undefined && { directions: options.params.directions }),
    page: options.params?.page ?? "page",
    pageSize: options.params?.pageSize ?? "page_size",
  };

  const supported = new Set<ListCheck>(["includes"]);
  if (meta || stated.search.length > 0) supported.add("search");
  if (meta || stated.filters.length > 0) supported.add("filters");
  if (meta || stated.ordering.length > 0) supported.add("ordering");
  if (meta || stated.defaultOrdering) supported.add("default-ordering");
  const paging = pagingOf(options.pagination, options.params);
  if (paging) supported.add("pagination");
  if (paging?.states.total) supported.add("pagination-meta");
  if (paging?.maxSize !== undefined) supported.add("page-size");
  if (options.rejects) supported.add("rejects");
  const kinds = [stated.search, stated.filters, stated.ordering].filter((f) => f.length > 0);
  if (meta || kinds.length >= 2) supported.add("combined");

  for (const check of [...(settings.checks ?? []), ...(settings.except ?? [])]) {
    if (!CHECKS.includes(check)) {
      throw new TypeError(
        `crudSuite(${name}): unknown list check "${check}" (checks: ${CHECKS.join(", ")}).`,
      );
    }
  }
  for (const check of settings.checks ?? []) {
    if (!supported.has(check)) {
      throw new TypeError(
        `crudSuite(${name}): the list check "${check}" needs ${NEEDS[check]} on the resource's \`${operation}\`.`,
      );
    }
  }
  const except = new Set<ListCheck>(settings.except ?? []);
  if (settings.valid === false) except.add("includes");
  const wanted = (check: ListCheck) =>
    (settings.checks ? settings.checks.includes(check) : supported.has(check)) &&
    !except.has(check);

  // Everything a case needs, read once per case.
  const prepare = async (context: CaseContext) => {
    const features = meta ? await readMeta(context, resource, options, stated) : stated;
    const fresh = await resolveTarget(context, resource, operation, [settings.dependsOn]);
    const base = baseQuery(fresh.record as ItemOf<TDef>, settings, features, param.search);
    /** `expect: null` takes any status, for checks of what the list rejects. */
    const list = async (
      query: AnyRecord,
      title: string,
      expect: CallOptions["expect"] | null = OK,
    ) => {
      const client = loose(context, resource, fresh.params);
      const sent = orderingOnWire(context, resource, query, param);
      const response = await context.step(title, () =>
        client[operation]({
          query: sent as NonNullable<CallOptions["query"]>,
          ...(expect !== null && { expect }),
        }),
      );
      return response as HttpResponse<unknown>;
    };
    const rows = async (query: AnyRecord, title: string) =>
      ((await list(query, title)).body ?? []) as Rows;
    return { features, fresh, base, list, rows };
  };
  type Prepared = Awaited<ReturnType<typeof prepare>>;

  /** A second record besides the fresh one, under the same parent, so an order or a second page has rows to show. */
  const more = async (context: CaseContext, prepared: Prepared) => {
    if (resource.operations.create) await context.create(resource, prepared.fresh.params as never);
  };

  /** With a meta document, what it lists is known only when the case runs. */
  const needs = (check: ListCheck, has: boolean) => {
    if (!has) {
      throw new TypeError(
        `The list meta of ${name} (${typeof meta === "string" ? meta : meta?.endpoint}) names no ${NEEDS[check]}; leave "${check}" out with \`${operation}: { except: ["${check}"] }\`.`,
      );
    }
  };

  const cases: PlanNode[] = [];

  if (wanted("includes")) {
    cases.push(
      testCase("includes the record", async (context) => {
        const { fresh, base, rows } = await prepare(context);
        const found = await rows(base ?? {}, `${operation} ${name}${describeQuery(base)}`);
        const ids = found.map((row) => row[idField(resource)]);
        context.assert.ok(
          ids.some((id) => same(id, fresh.id)),
          `${name} ${String(fresh.id)} is not in the ${operation} (${ids.length} row(s) returned).${
            base
              ? ""
              : ` If the ${operation} is paginated, state its search fields (\`${operation}: { search: ["name"] }\`) or give the suite \`${operation}: { query: (record) => ({ … }) }\` to bring it onto the first page.`
          }`,
        );
      }),
    );
  }

  const searchBy = async (context: CaseContext, prepared: Prepared, field: string) => {
    const { fresh, features, rows } = prepared;
    const value = fieldOf(fresh.record, field);
    if (typeof value !== "string" && typeof value !== "number") {
      throw new TypeError(
        `The ${name} record has no \`${field}\` to search for (search fields come from the list's \`search\`${meta ? " and its meta" : ""}).`,
      );
    }
    const term = String(value);
    const found = await rows({ [param.search]: term }, `search ${name} for ${term} (its ${field})`);
    context.assert.ok(
      found.some((row) => same(row[idField(resource)], fresh.id)),
      `Searching ${name} for ${JSON.stringify(term)} (its ${field}) did not return ${name} ${String(fresh.id)} (${found.length} row(s)).`,
    );
    // A row that has a search field must hold the term in one of them.
    const stray = found.filter((row) => {
      const values = features.search.map((f) => fieldOf(row, f)).filter((v) => v !== undefined);
      return values.length > 0 && !values.some((v) => contains(v, term));
    });
    context.assert.ok(
      stray.length === 0,
      `Searching ${name} for ${JSON.stringify(term)} returned ${stray.length} row(s) with it in none of ${features.search.join(", ")}, e.g. ${JSON.stringify(stray[0])}.`,
    );
  };

  if (wanted("search")) {
    if (meta) {
      cases.push(
        testCase("searches by each search field", async (context) => {
          const prepared = await prepare(context);
          needs("search", prepared.features.search.length > 0);
          for (const field of prepared.features.search) await searchBy(context, prepared, field);
        }),
      );
    } else {
      for (const field of stated.search) {
        cases.push(
          testCase(`searches by ${field}`, async (context) =>
            searchBy(context, await prepare(context), field),
          ),
        );
      }
    }
  }

  const filterBy = async (context: CaseContext, prepared: Prepared, filter: Filter) => {
    const { fresh, base, rows } = prepared;
    const own = recordValue(fresh.record, filter, name);
    const checkRows = (found: Rows, query: AnyRecord, accepts: (value: unknown) => boolean) => {
      const wrong = found.filter((row) => !accepts(rowValue(row, filter)));
      context.assert.ok(
        wrong.length === 0,
        `Filtering ${name} by ${conditions(query)} returned ${wrong.length} row(s) that do not match, e.g. ${JSON.stringify(wrong[0])}.`,
      );
    };
    const includes = async (query: AnyRecord) => {
      if (!base) return;
      const both = { ...query, ...base };
      const found = await rows(both, `${operation} ${name}${describeQuery(both)}`);
      context.assert.ok(
        found.some((row) => same(row[idField(resource)], fresh.id)),
        `Filtering ${name} by ${conditions(query)} left out ${name} ${String(fresh.id)}, whose ${filter.field} is ${JSON.stringify(own)}.`,
      );
    };

    switch (filter.kind) {
      case "exact":
      case "id": {
        const query = { [filter.param]: own };
        const found = await rows(query, `${operation} ${name}${describeQuery(query)}`);
        context.assert.ok(
          found.length > 0,
          `Filtering ${name} by ${filter.param} returned no rows.`,
        );
        checkRows(found, query, (value) => same(value, own));
        await includes(query);
        return;
      }
      case "choices":
      case "boolean": {
        const values =
          filter.kind === "boolean"
            ? [true, false]
            : (filter.values ?? enumOf(resource, operation, filter.field) ?? []);
        if (values.length === 0) {
          throw new TypeError(
            `${name}: the "${filter.param}" filter has no choices to try; give \`values\`, or an enum in the list's response schema.`,
          );
        }
        for (const choice of values) {
          const query = { [filter.param]: choice };
          const found = await rows(query, `${operation} ${name}${describeQuery(query)}`);
          checkRows(found, query, (value) => same(value, choice));
        }
        await includes({ [filter.param]: own });
        return;
      }
      case "range":
      case "date-range": {
        const bound = boundOf(filter, own);
        const query = { [filter.min]: bound, [filter.max]: bound };
        const found = await rows(query, `${operation} ${name}${describeQuery(query)}`);
        checkRows(found, query, (value) => between(value, own, own, filter.kind));
        const from = { [filter.min]: bound };
        const above = await rows(from, `${operation} ${name}${describeQuery(from)}`);
        context.assert.ok(above.length > 0, `Filtering ${name} by ${filter.min} returned no rows.`);
        checkRows(above, from, (value) => between(value, own, undefined, filter.kind));
        await includes(query);
        return;
      }
      case "contains": {
        const text = String(own);
        const part = text.length > 4 ? text.slice(1, -1) : text;
        const query = { [filter.param]: part };
        const found = await rows(query, `${operation} ${name}${describeQuery(query)}`);
        checkRows(found, query, (value) => contains(value, part));
        await includes(query);
        return;
      }
    }
  };

  if (wanted("filters")) {
    if (meta) {
      cases.push(
        testCase("filters by each filter", async (context) => {
          const prepared = await prepare(context);
          needs("filters", prepared.features.filters.length > 0);
          for (const filter of prepared.features.filters) {
            await filterBy(context, prepared, filter);
          }
        }),
      );
    } else {
      for (const filter of stated.filters) {
        cases.push(
          testCase(`filters by ${filter.param}`, async (context) =>
            filterBy(context, await prepare(context), filter),
          ),
        );
      }
    }
  }

  const orderBy = async (context: CaseContext, prepared: Prepared, order: string | undefined) => {
    const query = order === undefined ? {} : { [param.ordering]: order };
    const found = await prepared.rows(
      query,
      order === undefined
        ? `${operation} ${name} with no ordering`
        : `${operation} ${name} ordered by ${order}`,
    );
    const by = order ?? (prepared.features.defaultOrdering as string);
    const at = outOfOrder(found, by);
    context.assert.ok(
      at === -1,
      `${name} ${order === undefined ? `with no ordering (by default ${by})` : `ordered by ${order}`} is out of order at row ${at + 1}: ${JSON.stringify(fieldOf(found[at - 1], by.replace(/^-/, "")))} then ${JSON.stringify(fieldOf(found[at], by.replace(/^-/, "")))}.`,
    );
  };

  if (wanted("ordering")) {
    const both = async (context: CaseContext, prepared: Prepared, field: string) => {
      await orderBy(context, prepared, field);
      await orderBy(context, prepared, `-${field}`);
    };
    if (meta) {
      cases.push(
        testCase("orders by each field, both ways", async (context) => {
          const prepared = await prepare(context);
          needs("ordering", prepared.features.ordering.length > 0);
          await more(context, prepared);
          for (const field of prepared.features.ordering) await both(context, prepared, field);
        }),
      );
    } else {
      for (const field of stated.ordering) {
        cases.push(
          testCase(`orders by ${field}, both ways`, async (context) => {
            const prepared = await prepare(context);
            await more(context, prepared);
            await both(context, prepared, field);
          }),
        );
      }
    }
  }

  if (wanted("default-ordering")) {
    const title = meta
      ? "is ordered as its meta says without an ordering"
      : `is ordered by ${stated.defaultOrdering} without an ordering`;
    cases.push(
      testCase(title, async (context) => {
        const prepared = await prepare(context);
        needs("default-ordering", prepared.features.defaultOrdering !== undefined);
        await more(context, prepared);
        await orderBy(context, prepared, undefined);
      }),
    );
  }

  /** One page: its rows and the response as the API sent it, for its next, prev and total. */
  const pageOf = async (prepared: Prepared, query: AnyRecord, title: string) => {
    const response = await prepared.list(query, title);
    return { rows: (response.body ?? []) as Rows, raw: response.raw };
  };
  type Page = Awaited<ReturnType<typeof pageOf>>;
  const describePage = (query: AnyRecord) => `${operation} ${name}${describeQuery(query)}`;

  if (wanted("pagination") && paging) {
    cases.push(
      testCase("pages through results", async (context) => {
        const prepared = await prepare(context);
        await more(context, prepared);
        const key = idField(resource);
        const firstQuery = paging.first(1);
        const secondOf = (page: Page) => {
          const query = paging.after(firstQuery, page.raw);
          if (!query) {
            context.assert.ok(
              false,
              `The first page of ${name} (size 1) says there is no next page, though ${name} has at least 2 rows${paging.linked ? ` (no next ${paging.style === "cursor" ? "cursor" : "link"} in the response; set \`pagination.next\` to where it is)` : ""}.`,
            );
          }
          return query as AnyRecord;
        };
        // Other tests may add rows between two requests, which shifts every page by one. Page 1
        // is read again after page 2: when it changed, the table moved, so the pair is read again.
        let first = await pageOf(
          prepared,
          firstQuery,
          `${describePage(firstQuery)}: the first page`,
        );
        let secondQuery = secondOf(first);
        let second = await pageOf(prepared, secondQuery, `${describePage(secondQuery)}: the next`);
        for (let tries = 1; tries < STABLE_READS; tries++) {
          const again = await pageOf(prepared, firstQuery, `${describePage(firstQuery)} again`);
          if (same(again.rows[0]?.[key], first.rows[0]?.[key])) break;
          first = again;
          secondQuery = secondOf(first);
          second = await pageOf(prepared, secondQuery, `${describePage(secondQuery)}: the next`);
        }
        context.assert.equal(
          first.rows.length,
          1,
          `Page 1 of size 1 has ${first.rows.length} rows.`,
        );
        context.assert.equal(
          second.rows.length,
          1,
          `Page 2 of size 1 has ${second.rows.length} rows.`,
        );
        context.assert.ok(
          !same(first.rows[0]?.[key], second.rows[0]?.[key]),
          `Pages 1 and 2 both hold ${name} ${String(first.rows[0]?.[key])}.`,
        );
        if (paging.states.prev) {
          context.assert.soft.ok(
            !present(paging.prevOf(first.raw)),
            `The first page of ${name} has a previous page: ${JSON.stringify(paging.prevOf(first.raw))}.`,
          );
          context.assert.soft.ok(
            present(paging.prevOf(second.raw)),
            `The second page of ${name} has no previous page.`,
          );
        }
        const twoQuery = paging.first(2);
        const two = await pageOf(prepared, twoQuery, describePage(twoQuery));
        context.assert.ok(two.rows.length <= 2, `A page of size 2 has ${two.rows.length} rows.`);
        context.assert.flush();
      }),
    );
  }

  if (wanted("pagination-meta") && paging) {
    cases.push(
      testCase("counts its rows in its total", async (context) => {
        const prepared = await prepare(context);
        if (!prepared.base) {
          throw new TypeError(
            `${name}: counting rows needs a query only the test's records match: state the ${operation}'s \`search\`, or give the suite \`${operation}: { query: (record) => ({ … }) }\`.`,
          );
        }
        // Only the fresh record matches: other tests cannot change the count meanwhile.
        let query: AnyRecord | undefined = { ...prepared.base, ...paging.first(1) };
        const totals: unknown[] = [];
        let rows = 0;
        let last: Page | undefined;
        for (let n = 0; query && n < MAX_COUNTED_PAGES; n++) {
          // Past the last page, many APIs answer 404 (Django's "Invalid page"), not an empty one.
          const page = await prepared.list(query, describePage(query), n === 0 ? OK : [...OK, 404]);
          if (page.status === 404) break;
          last = { rows: (page.body ?? []) as Rows, raw: page.raw };
          totals.push(paging.totalOf(last.raw));
          if (last.rows.length === 0) break;
          rows += last.rows.length;
          query = paging.after(query as Record<string, string | number | boolean>, last.raw);
        }
        const total = Number(totals[0]);
        context.assert.ok(
          totals[0] !== undefined && totals[0] !== null && Number.isFinite(total),
          `The ${operation} of ${name} has no total where \`pagination.total\` says (got ${JSON.stringify(totals[0])}).`,
        );
        context.assert.soft.ok(
          totals.every((value) => Number(value) === total),
          `The total of ${name}${describeQuery(prepared.base)} changed from page to page: ${totals.map(String).join(", ")}.`,
        );
        context.assert.soft.equal(
          total,
          rows,
          `The total of ${name}${describeQuery(prepared.base)} is ${total}, but its pages hold ${rows} row(s).`,
        );
        if (paging.states.next && last) {
          context.assert.soft.ok(
            !present(paging.nextOf(last.raw)),
            `The last page of ${name}${describeQuery(prepared.base)} still has a next page: ${JSON.stringify(paging.nextOf(last.raw))}.`,
          );
        }
        context.assert.flush();
      }),
    );
  }

  if (wanted("page-size") && paging?.maxSize !== undefined) {
    const max = paging.maxSize;
    cases.push(
      testCase(`holds a page to ${max} row${max === 1 ? "" : "s"}`, async (context) => {
        const prepared = await prepare(context);
        const full = paging.first(max);
        const taken = await pageOf(prepared, full, `${describePage(full)}: the most it allows`);
        const query = paging.first(max + 1);
        const response = await prepared.list(query, `${describePage(query)}: one more`, null);
        // Refusing is an answer too.
        if (CLIENT_ERRORS.includes(response.status)) return;
        context.assert.ok(
          OK.includes(response.status),
          `Asked for ${max + 1} rows, the ${operation} of ${name} answered ${response.status}; expected a page of at most ${max}, or a refusal (${CLIENT_ERRORS.join(", ")}).`,
        );
        const rows = ((response.body ?? []) as Rows).length;
        context.assert.ok(
          rows <= max && taken.rows.length <= max,
          `Asked for ${max + 1} rows, the ${operation} of ${name} answered ${rows}; its stated \`maxSize\` is ${max}.`,
        );
        if (paging.states.size) {
          const size = Number(paging.sizeOf(response.raw) ?? Number.NaN);
          context.assert.ok(
            size <= max,
            Number.isNaN(size)
              ? `The ${operation} of ${name} has no page size where \`pagination.size\` says.`
              : `Asked for ${max + 1} rows, the ${operation} of ${name} says its page is of ${size}; its stated \`maxSize\` is ${max}.`,
          );
          return;
        }
        // A short table shows nothing: all of it fits on the page, held to a size or not.
        const total = Number(paging.totalOf(response.raw) ?? Number.NaN);
        const cut = total > rows || (paging.linked && present(paging.nextOf(response.raw)));
        if (rows === max && cut) return;
        throw new TypeError(
          `${name}: asked for ${max + 1} rows, the ${operation} answered ${rows}, all of them or a page held to ${max}: it does not say which. State where the response has its page size (\`pagination: { maxSize: ${max}, size: "meta.page_size" }\`), or leave the check out with \`${operation}: { except: ["page-size"] }\`.`,
        );
      }),
    );
  }

  if (wanted("rejects")) {
    const setting = options.rejects;
    const status =
      typeof setting === "object" && setting.status !== undefined ? setting.status : undefined;
    const rejected = async (
      context: CaseContext,
      prepared: Prepared,
      query: AnyRecord,
      what: string,
    ) => {
      const response = await prepared.list(
        query,
        `${operation} ${name}${describeQuery(query)}`,
        null,
      );
      const wanted = status === undefined ? CLIENT_ERRORS : status;
      context.assert.soft.ok(
        (typeof wanted === "number" ? [wanted] : wanted).includes(response.status),
        `${name}: ${what} answered ${response.status}; expected ${status === undefined ? "a 4xx error" : statusList(status)}.`,
      );
    };
    cases.push(
      testCase("rejects ordering by an unknown field", async (context) => {
        const prepared = await prepare(context);
        await rejected(
          context,
          prepared,
          { [param.ordering]: "not_a_field" },
          "an unknown ordering",
        );
      }),
    );
    if (paging?.style === "page") {
      cases.push(
        testCase("rejects a page past the end", async (context) => {
          const prepared = await prepare(context);
          await rejected(context, prepared, { [param.page]: 1_000_000 }, "a page past the end");
        }),
      );
    }
    const typed = (filter: Filter) => WRONG[filter.kind] !== undefined;
    if (meta || stated.filters.some(typed)) {
      cases.push(
        testCase("rejects a filter value of the wrong type", async (context) => {
          const prepared = await prepare(context);
          const filters = prepared.features.filters.filter(typed);
          needs("filters", filters.length > 0);
          for (const filter of filters) {
            const key = filter.kind.endsWith("range") ? filter.min : filter.param;
            await rejected(
              context,
              prepared,
              { [key]: WRONG[filter.kind] },
              `${key} = ${WRONG[filter.kind]}`,
            );
          }
        }),
      );
    }
  }

  if (wanted("combined")) {
    cases.push(
      testCase("combines search, filters and ordering", async (context) => {
        const prepared = await prepare(context);
        const { features, fresh, base, rows } = prepared;
        const filters = features.filters.filter((f) => f.kind !== "contains");
        const order = features.ordering[0];
        const query: AnyRecord = { ...base };
        for (const filter of filters) {
          const own = recordValue(fresh.record, filter, name);
          if (filter.kind.endsWith("range"))
            Object.assign(query, {
              [filter.min]: boundOf(filter, own),
              [filter.max]: boundOf(filter, own),
            });
          else query[filter.param] = own;
        }
        if (order) query[param.ordering] = `-${order}`;
        const used = [base, filters.length > 0, order].filter(Boolean).length;
        if (used < 2) {
          throw new TypeError(
            `${name}: combining needs two of search, filters and ordering; leave "combined" out with \`${operation}: { except: ["combined"] }\`.`,
          );
        }
        const found = await rows(query, `${operation} ${name}${describeQuery(query)}`);
        if (base) {
          context.assert.ok(
            found.some((row) => same(row[idField(resource)], fresh.id)),
            `${name}${describeQuery(query)} left out ${name} ${String(fresh.id)}, which matches it.`,
          );
        }
        for (const filter of filters) {
          const own = recordValue(fresh.record, filter, name);
          const wrong = found.filter(
            (row) =>
              !(filter.kind.endsWith("range")
                ? between(rowValue(row, filter), own, own, filter.kind)
                : same(rowValue(row, filter), own)),
          );
          context.assert.ok(
            wrong.length === 0,
            `${name}${describeQuery(query)} returned ${wrong.length} row(s) whose ${filter.field} does not match, e.g. ${JSON.stringify(wrong[0])}.`,
          );
        }
        if (order) {
          const at = outOfOrder(found, `-${order}`);
          context.assert.ok(
            at === -1,
            `${name}${describeQuery(query)} is out of order at row ${at + 1}.`,
          );
        }
      }),
    );
  }

  // "includes the record" proves the list works; the rest check what it can do.
  return cases.map((node) =>
    tagged(
      node,
      node.title === "includes the record"
        ? "happy"
        : node.title.startsWith("rejects")
          ? "validation"
          : "list",
    ),
  );
}

const NEEDS: Readonly<Record<ListCheck, string>> = {
  includes: "nothing",
  search: "`search` fields",
  filters: "`filters`",
  ordering: "`ordering` fields",
  "default-ordering": "a `defaultOrdering`",
  pagination: "`pagination`",
  "pagination-meta": "a `pagination.total`",
  "page-size": "a `pagination.maxSize`",
  rejects: "`rejects: true`",
  combined: "two of `search`, `filters` and `ordering`",
};

/** A value of the wrong type for each kind of filter; `exact` and `contains` take any text. */
const WRONG: Partial<Record<FilterKind, string>> = {
  id: "not-an-id",
  boolean: "not-a-boolean",
  choices: "not-a-choice",
  range: "not-a-number",
  "date-range": "not-a-date",
};
