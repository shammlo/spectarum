import { createAssert } from "../assert/assert.js";
import { compare } from "../assert/compare.js";
import { show, statusLine } from "../assert/format.js";
import { bodyKeysOf } from "../data/schema.js";
import { branchSchema } from "../data/union.js";
import { isPlainObject } from "../http/case.js";
import type { HttpClient } from "../http/client.js";
import type { HttpResponse } from "../http/response.js";
import { type Action, sendAction } from "../resources/action.js";
import {
  type CallOptions,
  createClient,
  type ItemOf,
  type RecordId,
  type ResourceClient,
} from "../resources/client.js";
import type { WriteOptions } from "../resources/options.js";
import { pagingOf } from "../resources/pagination.js";
import { type PathParamValue, pathParamNames } from "../resources/path.js";
import {
  type DependencyValue,
  type DependsOn,
  type DependsOnContext,
  type ExistingOptions,
  type FindOptions,
  isResource,
  type Resource,
  type ResourceDefinition,
} from "../resources/resource.js";
import type { StandardSchemaV1 } from "../resources/standard-schema.js";
import { hash } from "../run/run-context.js";
import {
  type AnyRecord,
  type BuildOptions,
  type Built,
  type BuiltDependency,
  DependencyError,
  type DependencyPick,
  type FactoryOptions,
  type GeneratedData,
  type Overrides,
} from "./factory-types.js";
import { bodyOf, createdByTests, isMarked, MARKED, nameFromPath, readable } from "./marking.js";
import type { CallAction } from "./session.js";

type CreateClient = {
  create(body: unknown, options?: CallOptions): Promise<HttpResponse>;
  list?(options?: CallOptions): Promise<HttpResponse>;
  table?(options?: CallOptions): Promise<HttpResponse>;
  idOf(response: HttpResponse): RecordId | undefined;
  scope?(params: Record<string, PathParamValue>): CreateClient;
};

/** Builds and creates records with their dependencies. One per test, one per worker. */
export class RecordFactory {
  readonly #options: FactoryOptions;
  readonly #clients = new Map<Resource, CreateClient>();
  readonly #shared = new Map<Resource, Promise<RecordId>>();
  readonly #picks: DependencyPick[] = [];
  readonly #pickCounts = new Map<string, number>();
  readonly #generated: GeneratedData[] = [];
  readonly #generations = new Map<string, number>();

  constructor(options: FactoryOptions) {
    this.#options = options;
  }

  /** Resolves the payload for `resource` (creating its dependencies) without creating it. */
  async build<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides: Overrides<TDef> = {} as Overrides<TDef>,
    options: BuildOptions = {},
  ): Promise<Built<TDef>> {
    return this.#build(resource, overrides, [], [resource], options) as Promise<Built<TDef>>;
  }

  /** Creates `resource` and its dependencies; fails with the response unless it succeeds. */
  async create<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides: Overrides<TDef> = {} as Overrides<TDef>,
  ): Promise<ItemOf<TDef>> {
    if (!resource.operations.create) {
      throw new TypeError(`${this.#name(resource)} has no "create" operation.`);
    }
    const built = await this.#build(resource, overrides, [], [resource]);
    const response = await this.#client(resource, built.params).create(built.body);

    if (!response.ok) {
      createAssert({ redactor: this.#options.config.redactor }).status(
        response,
        [200, 201],
        `Could not create ${this.#name(resource)}.`,
      );
    }
    return response.body as ItemOf<TDef>;
  }

  /**
   * The typed client for any resource; records it creates are cleaned up with this factory's
   * ledger. Nested resources need their path parameters: `clientFor(items, { orderId: 7 })`.
   */
  clientFor<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    params: Readonly<Record<string, PathParamValue>> = {},
  ): ResourceClient<TDef> {
    const missing = pathParamNames(resource.path).filter((name) => params[name] === undefined);
    if (missing.length > 0) {
      throw new TypeError(
        `${this.#name(resource)} needs ${missing.map((name) => `\`${name}\``).join(", ")} to build ${resource.path}.`,
      );
    }
    return this.#client(resource, params) as unknown as ResourceClient<TDef>;
  }

  /** Picks a random existing record (seeded, never one a test created). */
  async existing<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    options: ExistingOptions<ItemOf<TDef>> = {},
  ): Promise<ItemOf<TDef>> {
    const { record } = await this.#pickRecord(resource, options as ExistingOptions, [], []);
    return record as ItemOf<TDef>;
  }

  /** The row whose fields match `where`, made by a test or not. */
  async find<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    where: AnyRecord,
    options: FindOptions = {},
  ): Promise<ItemOf<TDef>> {
    return (await this.#find(resource, where, options, [], [])) as ItemOf<TDef>;
  }

  /** What a `dependsOn` function receives. */
  #context(chain: readonly string[], stack: readonly Resource[]): DependsOnContext {
    return {
      create: async (target, overrides = {}) => {
        this.#checkCycle(target, chain, stack);
        const { record } = await this.#createRecord(target, overrides, chain, stack, false);
        return record as never;
      },
      existing: async (target, options = {}) => {
        const { record } = await this.#pickRecord(target, options as ExistingOptions, chain, stack);
        return record as never;
      },
      find: (async (target: unknown, where: AnyRecord, options: FindOptions = {}) => {
        const resource = isResource(target) ? target : stack.at(-1);
        if (!resource) throw new TypeError("`find(self, …)` is for a resource's own `dependsOn`.");
        return this.#find(resource, where, options, chain, stack);
      }) as DependsOnContext["find"],
      unique: (label) => this.#options.run.unique(label),
      call: ((action, input, options) => this.call(action, input, options)) as CallAction,
      http: (platform) => this.#http(platform),
    };
  }

  /** The platform client, with this factory's credentials. */
  http(platform: string): HttpClient {
    return this.#http(platform);
  }

  /** Sends an action with this factory's credentials. */
  call(action: Action, input?: Readonly<AnyRecord>, options?: CallOptions): Promise<HttpResponse> {
    return sendAction(
      this.#http(action.resource.platform),
      action,
      input,
      options,
      this.#options.validate ?? true,
    );
  }

  /**
   * A valid body for `schema` from the config's `data`, e.g. an action's; seeded like a
   * resource's payload. Throws, saying what to do, when there is no `data`.
   */
  async generate(schema: StandardSchemaV1, name: string): Promise<AnyRecord> {
    const { data } = this.#options.config;
    if (!data) {
      throw new TypeError(
        `${name} needs a valid body: give it a \`sample\`, or set \`data\` in the config (e.g. \`data: schemaData()\`) to generate one from its schema.`,
      );
    }
    const nth = (this.#generations.get(name) ?? 0) + 1;
    this.#generations.set(name, nth);
    const seed = `${this.#options.seed}/${name}#${nth}`;
    const values = await data.generate(schema, {
      name,
      seed,
      unique: (label) => this.#options.run.unique(label),
      omit: [],
    });
    this.#generated.push({ field: name, resource: name, seed });
    return { ...values };
  }

  #http(platform: string): HttpClient {
    const { config, transport, auth, headers } = this.#options;
    return createClient(
      config,
      {},
      {
        ...(transport && { transport }),
        ...(headers && { headers }),
        ...(auth && { auth }),
      },
    ).platform(platform);
  }

  #checkCycle(target: Resource, chain: readonly string[], stack: readonly Resource[]): void {
    if (stack.includes(target)) {
      const names = [...stack, target].map((r) => this.#name(r)).join(" → ");
      throw new DependencyError(`Circular dependency: ${names}.`, chain);
    }
  }

  /** Existing records picked so far, in order. */
  get picks(): readonly DependencyPick[] {
    return this.#picks;
  }

  /** Payloads generated so far, in order. */
  get generated(): readonly GeneratedData[] {
    return this.#generated;
  }

  /**
   * Whether a record a test makes of `resource` carries a `unique()` value, so `existing()` can
   * leave it out. Answered once per resource, from its `sample` (run with a stand-in `unique`)
   * and the fields of its create body marked `.meta({ unique })` that the sample leaves to the
   * generator. A resource no test can create, or one whose payload cannot be told in advance
   * (a `dependsOn` function, a body that cannot be read), counts as marked.
   */
  #marked(resource: Resource): boolean {
    let marked = MARKED.get(resource);
    if (marked !== undefined) return marked;
    marked = isMarked(resource, this.#name(resource));
    MARKED.set(resource, marked);
    return marked;
  }

  /** The name used in reports: the session's key for the resource, or its path. */
  #name(resource: Resource): string {
    return this.#options.names.get(resource) ?? nameFromPath(resource.path);
  }

  async #build(
    resource: Resource,
    overrides: AnyRecord,
    chain: readonly string[],
    stack: readonly Resource[],
    options: BuildOptions = {},
  ): Promise<{
    body: AnyRecord;
    params: Record<string, PathParamValue>;
    dependencies: Record<string, BuiltDependency>;
  }> {
    const operation = options.operation ?? "create";
    const paramsOnly = options.paramsOnly === true;
    const pathParams = new Set(pathParamNames(resource.path));
    const schema = paramsOnly ? undefined : bodyOf(resource, operation);
    const sends =
      !paramsOnly && (operation === "create" || operation === "update" || operation === "patch");
    // Fields of a body that can be read: a key outside them is not this operation's to fill.
    const fields = schema === undefined ? undefined : bodyKeysOf(schema);
    const wanted = (key: string) =>
      pathParams.has(key) || (sends && (fields === undefined || fields.has(key)));

    const extra = options.dependsOn;
    const layers = [
      resource.dependsOn,
      operation === "action" ? undefined : resource.operations[operation]?.options.dependsOn,
      ...(Array.isArray(extra) ? extra : [extra]),
    ].filter((layer): layer is DependsOn => layer !== undefined);

    // The last layer to name a key decides it; `false` drops it.
    const entries = new Map<string, { value: DependencyValue; layer: number }>();
    layers.forEach((layer, index) => {
      if (typeof layer === "function") return;
      for (const [key, value] of Object.entries(layer)) entries.set(key, { value, layer: index });
    });
    const needed = [...entries].filter(
      ([key, { value }]) =>
        key !== "id" && value !== false && !Object.hasOwn(overrides, key) && wanted(key),
    );

    const context = this.#context([...chain, `${this.#name(resource)}.dependsOn`], stack);
    // For the path alone, a function runs only when the maps leave part of the path empty:
    // it may be what names the parent, but anything else it makes is not needed.
    const pathFromMaps = [...pathParams].every(
      (key) => Object.hasOwn(overrides, key) || needed.some(([field]) => field === key),
    );
    const functions =
      paramsOnly && pathFromMaps
        ? []
        : layers.flatMap((layer, index) =>
            typeof layer === "function" ? [{ layer: index, run: layer }] : [],
          );
    // Settle every dependency before failing, so none is still being created during cleanup.
    const settled = await Promise.allSettled([
      ...needed.map(([field, { value }]) =>
        this.#provide(
          value as Exclude<DependencyValue, false>,
          [...chain, `${this.#name(resource)}.${field}`],
          stack,
          resource,
        ),
      ),
      ...functions.map(({ run }) => run(context)),
    ]);
    const failed = settled.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    const valueAt = (index: number) => (settled[index] as PromiseFulfilledResult<unknown>).value;

    // Each key's value from the highest layer that set it.
    const values = new Map<string, { value: unknown; layer: number }>();
    const put = (key: string, value: unknown, layer: number) => {
      const current = values.get(key);
      if (current === undefined || current.layer <= layer) values.set(key, { value, layer });
    };
    functions.forEach(({ layer }, index) => {
      const result = valueAt(needed.length + index);
      if (isPlainObject(result) && Object.hasOwn(result, "id")) {
        throw new DependencyError(
          `${this.#name(resource)}: its \`dependsOn\` function returned \`id\`, which says which record a test works on, not a field to send. Give it as its own key: \`dependsOn: { id: async ({ find }) => … }\`.`,
          chain,
        );
      }
      for (const [key, value] of Object.entries((result ?? {}) as AnyRecord)) {
        put(key, value, layer);
      }
    });
    for (const [key, { value, layer }] of entries) {
      if (value === false) {
        const current = values.get(key);
        if (current !== undefined && current.layer < layer) values.delete(key);
      }
    }
    const dependencies: Record<string, BuiltDependency> = {};
    needed.forEach(([field, { value, layer }], index) => {
      const id = valueAt(index);
      put(field, id, layer);
      if (typeof value !== "function" && value !== false) {
        const source = isResource(value) ? value : (value.resource ?? resource);
        dependencies[field] = { resource: source, id: id as RecordId };
      }
    });

    const params: Record<string, PathParamValue> = {};
    if (!sends) {
      for (const [key, { value }] of values) {
        if (pathParams.has(key)) params[key] = value as PathParamValue;
      }
      for (const [key, value] of Object.entries(overrides)) {
        if (pathParams.has(key)) params[key] = value as PathParamValue;
      }
      return { body: {}, params, dependencies };
    }

    const unique = (label?: string) => this.#options.run.unique(label);
    const sample = sampleFor(resource, operation, unique, wanted);
    // Generated data fills only what nothing else sets: sample, dependencies and overrides win.
    const omit = new Set([
      ...Object.keys(sample),
      ...values.keys(),
      ...entries.keys(),
      ...Object.keys(overrides),
      ...pathParams,
    ]);
    // A union body is generated as the branch the sample or overrides choose, never a mix.
    const chosen = schema && branchSchema(schema, { ...sample, ...overrides });
    const generated = await this.#generate(resource, chosen, chain, omit);
    const body: AnyRecord = { ...generated, ...sample };
    for (const [key, { value }] of values) {
      if (pathParams.has(key)) params[key] = value as PathParamValue;
      else body[key] = value;
    }
    for (const [field, value] of Object.entries(overrides)) {
      if (pathParams.has(field)) params[field] = value as PathParamValue;
      else body[field] = value;
    }
    return { body, params, dependencies };
  }

  /** The config's `data` for `resource`, or nothing when there is no source or schema to use. */
  async #generate(
    resource: Resource,
    schema: StandardSchemaV1 | undefined,
    chain: readonly string[],
    omit: ReadonlySet<string>,
  ): Promise<Readonly<AnyRecord>> {
    const { data } = this.#options.config;
    if (!data || !schema) return {};
    // A sample covers what a schema that cannot be read as JSON Schema would have generated.
    if (resource.sample !== undefined && !readable(schema)) return {};
    const name = this.#name(resource);
    const field = chain.at(-1) ?? name;
    const nth = (this.#generations.get(field) ?? 0) + 1;
    this.#generations.set(field, nth);
    const seed = `${this.#options.seed}/${field}#${nth}`;
    const values = await data.generate(schema, {
      name,
      seed,
      unique: (label) => this.#options.run.unique(label),
      omit: [...omit],
    });
    this.#generated.push({ field, resource: name, seed });
    return values;
  }

  /** Creates, reuses or picks one dependency and returns its id (or a function's value). */
  async #provide(
    source: Exclude<DependencyValue, false>,
    chain: readonly string[],
    stack: readonly Resource[],
    owner: Resource,
  ): Promise<unknown> {
    if (typeof source === "function") return source(this.#context(chain, stack));
    const target = isResource(source) ? source : (source.resource ?? owner);
    this.#checkCycle(target, chain, stack);
    if (isResource(source)) {
      const platform = this.#options.config.platforms[target.platform];
      const mode = platform?.dependencies ?? "create";
      if (mode === "create") return this.#createDependency(target, chain, stack);
      return this.#pick(target, { orCreate: mode === "existing-or-create" }, chain, stack);
    }
    switch (source.mode) {
      case "create":
        return this.#createDependency(target, chain, stack);
      case "shared":
        return (this.#options.worker ?? this).#sharedId(target, chain, stack);
      case "existing":
        return this.#pick(target, source.options, chain, stack);
    }
  }

  #sharedId(resource: Resource, chain: readonly string[], stack: readonly Resource[]) {
    let id = this.#shared.get(resource);
    if (id === undefined) {
      id = this.#createDependency(resource, chain, stack);
      // A failed shared record is retried by the next test instead of failing them all.
      id.catch(() => this.#shared.delete(resource));
      this.#shared.set(resource, id);
    }
    return id;
  }

  async #createDependency(
    resource: Resource,
    chain: readonly string[],
    stack: readonly Resource[],
  ): Promise<RecordId> {
    return (await this.#createRecord(resource, {}, chain, stack, true)).id;
  }

  /** Creates a record for a dependency; errors name the chain that needed it. */
  async #createRecord(
    resource: Resource,
    overrides: AnyRecord,
    chain: readonly string[],
    stack: readonly Resource[],
    needsSample: boolean,
  ): Promise<{ id: RecordId; record: unknown }> {
    const name = this.#name(resource);
    const where = chain.at(-1) ?? name;
    const create = resource.operations.create;
    // A dependsOn function or generated data can build the whole payload, like a sample.
    const canBuild =
      resource.sample !== undefined ||
      typeof resource.dependsOn === "function" ||
      (this.#options.config.data !== undefined && create?.body !== undefined);
    if (!create || (needsSample && !canBuild)) {
      const missing = !create
        ? 'has no "create" operation'
        : this.#options.config.data
          ? "has no `sample` and no `create: { body }`"
          : "has no `sample`";
      const field = where.split(".").at(-1);
      throw new DependencyError(
        `${where}: cannot create ${name} because it ${missing}. Give ${name} a \`sample\`, or pass \`${field}\` yourself.`,
        chain,
      );
    }

    const built = await this.#build(resource, overrides, chain, [...stack, resource]);
    const client = this.#client(resource, built.params);
    let response: HttpResponse;
    try {
      response = await client.create(built.body);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new DependencyError(`${where}: could not create ${name}: ${reason}`, chain, { cause });
    }
    if (!response.ok) {
      const detail = response.error?.message ? `: ${response.error.message}` : "";
      const fields =
        response.error?.fields.map((f) => `\n  - ${f.path}: ${f.message}`).join("") ?? "";
      throw new DependencyError(
        `${where}: could not create ${name}. ${response.request.method} ${response.request.url} → ${statusLine(response.status)}${detail}${fields}`,
        chain,
      );
    }
    const id = client.idOf(response);
    if (id === undefined) {
      throw new DependencyError(
        `${where}: created ${name}, but its response has no id. Set \`idField\` on ${name}.`,
        chain,
      );
    }
    return { id, record: response.body };
  }

  async #pick(
    resource: Resource,
    options: ExistingOptions,
    chain: readonly string[],
    stack: readonly Resource[],
  ): Promise<RecordId> {
    this.#checkCycle(resource, chain, stack);
    return (await this.#pickRecord(resource, options, chain, stack)).id;
  }

  /** The rows of a resource's list (or table), with the path filled for a nested one. */
  async #rows(
    resource: Resource,
    options: FindOptions,
    chain: readonly string[],
    stack: readonly Resource[],
    purpose: string,
    enough: (rows: readonly unknown[]) => boolean,
  ): Promise<{ rows: unknown[]; request: string; params: Record<string, PathParamValue> }> {
    const name = this.#name(resource);
    const field = chain.at(-1) ?? name;
    // The plain list, unless asked for the table, or the query is for one (filters, search).
    const { list, table } = resource.operations;
    const from =
      options.from ?? (list && !(options.query && table) ? "list" : table ? "table" : "list");
    if (!resource.operations[from]) {
      throw new DependencyError(
        `${field}: cannot ${purpose} ${name} because it has no "${from}" operation.`,
        chain,
      );
    }
    // A nested resource is read under a parent: the one given, or its `dependsOn`'s.
    let params: Record<string, PathParamValue> = { ...options.params };
    const missing = pathParamNames(resource.path).filter((key) => params[key] === undefined);
    if (missing.length > 0) {
      this.#checkCycle(resource, chain, stack);
      const built = await this.#build(resource, params, chain, [...stack, resource], {
        operation: from,
        paramsOnly: true,
      });
      params = { ...built.params, ...params };
      const still = missing.filter((key) => params[key] === undefined);
      if (still.length > 0) {
        throw new DependencyError(
          `${field}: cannot read ${name} (${resource.path}) without ${still.map((key) => `\`${key}\``).join(", ")}: add ${still.length === 1 ? "it" : "them"} to its \`dependsOn\`, e.g. \`dependsOn: { ${still[0]}: parents }\`.`,
          chain,
        );
      }
    }

    const client = this.#client(resource, params);
    const read = client[from] as NonNullable<CreateClient["list"]>;
    const get = async (query: Record<string, string | number | boolean> | undefined) => {
      try {
        return await read(query ? { query } : {});
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        throw new DependencyError(`${field}: could not list ${name}: ${reason}`, chain, { cause });
      }
    };

    // A paged list or table is read a large page at a time, and further pages only while none
    // of what was read will do, so a match past the first page is still found.
    const stated = resource.operations[from]?.options;
    const paging = pagingOf(stated?.pagination, stated?.params);
    // A query that asks for a page itself is read as it is.
    const paged = paging?.params.every((name) => options.query?.[name] === undefined)
      ? paging
      : undefined;
    const query = paged ? { ...options.query, ...paged.first(PICK_PAGE_SIZE) } : options.query;

    const response = await get(query);
    const request = `${response.request.method} ${response.request.url}`;
    if (!response.ok) {
      throw new DependencyError(
        `${field}: could not list ${name}. ${request} → ${statusLine(response.status)}`,
        chain,
      );
    }
    const rows = [...((response.body ?? []) as unknown[])];
    let pages = 1;
    let previous = idsOf(rows, resource.idField);
    let raw = response.raw;
    let asked = query ?? {};
    while (paged && pages < MAX_PICK_PAGES && previous !== "" && !enough(rows)) {
      const after = paged.after(asked as Record<string, string | number | boolean>, raw);
      if (!after) break;
      const next = await get(after);
      asked = after;
      raw = next.raw;
      // A page past the end (often a 404), an empty one, or the same one again: no more.
      const more = next.ok ? ((next.body ?? []) as unknown[]) : [];
      const ids = idsOf(more, resource.idField);
      if (more.length === 0 || ids === previous) break;
      rows.push(...more);
      previous = ids;
      pages += 1;
    }
    return {
      rows,
      request: pages > 1 ? `${request} and ${pages - 1} more page(s)` : request,
      params,
    };
  }

  /** The first row matching `where`, made by a test or not. */
  async #find(
    resource: Resource,
    where: AnyRecord,
    options: FindOptions,
    chain: readonly string[],
    stack: readonly Resource[],
  ): Promise<unknown> {
    const matches = (item: unknown) =>
      isPlainObject(item) && compare(item, where, { partial: true, lenient: true }).length === 0;
    const { rows, request } = await this.#rows(resource, options, chain, stack, "read", (read) =>
      read.some(matches),
    );
    const row = rows.find(matches);
    if (row === undefined) {
      const conditions = Object.entries(where).map(([k, v]) => `${k} = ${show(v)}`);
      throw new DependencyError(
        `${chain.at(-1) ?? this.#name(resource)}: no ${this.#name(resource)} where ${conditions.join(", ")} (${request} returned ${rows.length} row(s)).`,
        chain,
      );
    }
    return row;
  }

  /** Picks a random matching record that no test created; seeded, so it can be replayed. */
  async #pickRecord(
    resource: Resource,
    options: ExistingOptions,
    chain: readonly string[],
    stack: readonly Resource[],
  ): Promise<{ id: RecordId; record: unknown }> {
    const name = this.#name(resource);
    const field = chain.at(-1) ?? name;
    if (options.allowUnmarked !== true && !this.#marked(resource)) {
      throw new DependencyError(
        `${field}: will not pick an existing ${name}: a ${name} a test makes has no \`unique()\` value, so it looks like one the API had, and a test could pick one another test is deleting. Give ${name} a \`sample\` that names it with \`unique()\` (\`sample: ({ unique }) => ({ name: unique("${name}") })\`), or mark a field \`.meta({ unique: true })\`. If no test creates ${name} while this runs, pass \`allowUnmarked: true\`.`,
        chain,
      );
    }

    const idField = resource.idField ?? "id";
    const usable = (item: unknown): item is Record<string, unknown> =>
      isPlainObject(item) &&
      !createdByTests(item, this.#options.run.runId) &&
      item[idField] !== undefined &&
      (options.where === undefined ||
        compare(item, options.where, { partial: true, lenient: true }).length === 0);
    const { rows, request, params } = await this.#rows(
      resource,
      options,
      chain,
      stack,
      "pick an existing",
      (read) => read.some(usable),
    );
    const candidates = rows.filter(usable);

    if (candidates.length === 0) {
      if (options.orCreate) return this.#createRecord(resource, params, chain, stack, true);
      const conditions = Object.entries(options.where ?? {}).map(([k, v]) => `${k} = ${show(v)}`);
      const filter = conditions.length > 0 ? ` where ${conditions.join(", ")}` : "";
      throw new DependencyError(
        `${field}: no existing ${name}${filter} (${request} returned ${rows.length} record(s), none usable). Loosen \`where\`, seed one, or use \`${name}.existing({ orCreate: true })\`.`,
        chain,
      );
    }

    const key = chain.join(" ← ");
    const nth = (this.#pickCounts.get(key) ?? 0) + 1;
    this.#pickCounts.set(key, nth);
    const { seed } = this.#options.run;
    const index = hash(`${seed}:${key}:${nth}`) % candidates.length;
    const id = (candidates[index] as Record<string, unknown>)[idField] as RecordId;
    this.#picks.push({
      field,
      resource: name,
      id,
      position: index + 1,
      of: candidates.length,
      seed,
    });
    return { id, record: candidates[index] };
  }

  #client(resource: Resource, params: Record<string, PathParamValue>): CreateClient {
    let client = this.#clients.get(resource);
    if (!client) {
      const { config, ledger, transport, validate, auth, cleanupWith, headers, latency } =
        this.#options;
      const name = this.#name(resource);
      const api = createClient(config, { [name]: resource } as Record<string, Resource>, {
        ledger,
        ...(transport && { transport }),
        ...(headers && { headers }),
        ...(validate !== undefined && { validate }),
        ...(auth && { auth }),
        ...(cleanupWith && { cleanupWith }),
        ...(latency && { latency }),
      }) as unknown as Record<string, CreateClient>;
      client = api[name] as CreateClient;
      this.#clients.set(resource, client);
    }
    if (pathParamNames(resource.path).length === 0) return client;
    if (!client.scope) throw new TypeError(`${resource.path} cannot be scoped.`);
    return client.scope(params);
  }
}

export * from "./factory-types.js";

/** How many rows a paged list or table is asked for when a record is picked or found in it. */
const PICK_PAGE_SIZE = 100;
/** How many pages are read at most before giving up on finding one. */
const MAX_PICK_PAGES = 5;

/** The ids of a page, to tell it from the one before: an API that ignores `page` repeats it. */
function idsOf(rows: readonly unknown[], idField = "id"): string {
  return rows.map((row) => (isPlainObject(row) ? String(row[idField]) : "")).join(",");
}

/**
 * The sample for one operation: its own (`patch: { sample }`), else the resource's. An update or
 * patch keeps only the fields its body takes, since the resource's sample is a create payload
 * and an API may refuse a field it does not accept on change (`customerType` set once).
 */
function sampleFor(
  resource: Resource,
  operation: string,
  unique: (label?: string) => string,
  wanted: (key: string) => boolean,
): AnyRecord {
  const own =
    operation === "create" || operation === "update" || operation === "patch"
      ? (resource.operations[operation]?.options as WriteOptions | undefined)?.sample
      : undefined;
  if (own) return { ...own({ unique }) };
  const shared = resource.sample?.({ unique }) ?? {};
  if (operation === "create") return { ...shared };
  return Object.fromEntries(Object.entries(shared).filter(([key]) => wanted(key)));
}
