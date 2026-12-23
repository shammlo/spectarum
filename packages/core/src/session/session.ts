import { type AccessDefinition, permissionSet, personaOn } from "../access/access.js";
import type { ResolvedConfig } from "../config/config.js";
import type { PermissionName } from "../config/register.js";
import type { AuthStrategy, TokenStore } from "../http/auth.js";
import type { HttpClient } from "../http/client.js";
import { AuthError } from "../http/errors.js";
import type { HttpResponse } from "../http/response.js";
import type { Transport } from "../http/transport.js";
import type { Action, ActionArgs, ActionEndpoint, ActionResponse } from "../resources/action.js";
import {
  createClient,
  type ItemOf,
  type ResourceClient,
  type TypedClient,
} from "../resources/client.js";
import type { PathParamValue } from "../resources/path.js";
import type {
  ExistingOptions,
  FindOptions,
  Resource,
  ResourceDefinition,
} from "../resources/resource.js";
import type { StandardSchemaV1 } from "../resources/standard-schema.js";
import { createRunContext, type RunContext } from "../run/run-context.js";
import { isSecret, type Secret } from "../secrets/secret.js";
import {
  type BuildOptions,
  type Built,
  type DependencyPick,
  describeReplay,
  type FactoryOptions,
  type GeneratedData,
  type Overrides,
  RecordFactory,
} from "./factory.js";
import { LatencyRecorder } from "./latency.js";
import { type CleanupEntry, CleanupLedger, CleanupReport } from "./ledger.js";

type Resources = Readonly<Record<string, Resource>>;

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;

/** Options for one test's scope. */
export interface TestOptions {
  /**
   * Names the test, e.g. its title path. Generated data is seeded from the run seed and this
   * id, so a test gets the same data whichever worker runs it, and in whatever order.
   */
  readonly id?: string;
  /** Headers every request of the test sends, after the platform's; see `TestScope.headers`. */
  readonly headers?: Readonly<Record<string, string | Secret>>;
}

/** What `createSession` takes besides the config and resources. */
export interface SessionOptions {
  /** Defaults to `fetchTransport()`. Runner adapters pass their own. */
  readonly transport?: Transport;
  /** Validate response bodies against resource schemas. Defaults to `true`. */
  readonly validate?: boolean;
  /** Defaults to a run context for worker 0 sharing the run id in `SPECTARUM_RUN_ID`. */
  readonly run?: RunContext;
  /**
   * Where logins with `share: "run"` share their token between workers. The Playwright and
   * Vitest packages pass `fileTokenStore()`; without one, every login works per worker.
   */
  readonly tokens?: TokenStore;
}

/** Calls an action: `call(changePassword, { id: 7, body: { password: "…" } }, { expect: 200 })`. */
export type CallAction = <TDef extends ResourceDefinition, TSpec extends ActionEndpoint>(
  action: Action<TDef, TSpec>,
  ...args: ActionArgs<TDef, TSpec>
) => Promise<HttpResponse<ActionResponse<TSpec>>>;

/** Signs in with these credentials, through the config's `access.login`. */
export type Credentials = Readonly<Record<string, unknown>>;

/** Which of several provisioned users to act as; see `TestScope.as`. */
export interface ActOptions {
  /**
   * A name for the user, any you like: another name is another user, even with the same
   * permissions. The same name and permissions give the same user, for the whole worker.
   */
  readonly user?: string;
}

/** A provisioned user with exactly some permissions; see `TestScope.as`. */
export interface Actor {
  /** The platform it signs in to. On any other, its requests carry the default credentials. */
  readonly platform: string;
  /** What this user has, sorted; empty for a persona or a sign-in with credentials. */
  readonly permissions: readonly string[];
  /** The persona's name, when acting as one. */
  readonly persona?: string;
  /**
   * The typed client of a resource, signed in as this user. Records it creates are deleted
   * with the default credentials, so a user without delete permission can still create.
   */
  client<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    params?: Readonly<Record<string, PathParamValue>>,
  ): ResourceClient<TDef>;
  /** A platform client signed in as this user; defaults to the platform it signs in to. */
  http(platform?: string): HttpClient;
  /** Calls an action as this user. */
  readonly call: CallAction;
  /**
   * Whether this user can sign in now: `false` when the login is rejected, as it should be
   * after a password change or for a suspended account. Other errors (the API is down) throw.
   *
   * @example
   * const before = await as({ email: member.email, password: sent.password });
   * assert.ok(!(await before.signsIn()), "the old password no longer signs in");
   */
  signsIn(): Promise<boolean>;
}

/** What one test works with: a client whose creations are cleaned up when the test ends. */
export interface TestScope<TResources extends Resources> {
  /** The typed client; what it creates is deleted when the test ends. */
  readonly api: TypedClient<TResources>;
  /**
   * Adds headers to every request the test sends from now on, after the platform's own: a tenant
   * id, `Accept-Language`. Its users (`as`) and its cleanup send them too. A value of `undefined`
   * removes one; a secret's value is masked.
   *
   * @example
   * test.headers({ "x-tenant-id": tenant.id, "accept-language": "ar" });
   */
  headers(headers: Readonly<Record<string, string | Secret | undefined>>): void;
  /** The run the test belongs to. */
  readonly run: RunContext;
  /**
   * Creates a record from the resource's `sample` (and the config's `data`), creating its
   * dependencies first, and returns it. Everything is deleted when the test closes.
   *
   * @example
   * const product = await test.create(products, { price: 10 }); // category created too
   */
  create<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Overrides<TDef>,
  ): Promise<ItemOf<TDef>>;
  /**
   * The payload `create` would send, with dependencies created, for sending it yourself:
   * `const { body } = await test.build(products, { name: "" })`.
   */
  build<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Overrides<TDef>,
    options?: BuildOptions,
  ): Promise<Built<TDef>>;
  /** Picks a random existing record: seeded, never one a test created. */
  existing<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    options?: ExistingOptions<ItemOf<TDef>>,
  ): Promise<ItemOf<TDef>>;
  /** The row whose fields match `where`, made by a test or not: `find(priceList, { productId })`. */
  find<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    where: Readonly<Record<string, unknown>>,
    options?: FindOptions,
  ): Promise<ItemOf<TDef>>;
  /**
   * The typed client of one resource, for code that has the resource but not its key in
   * `api`. Nested resources need their path parameters: `client(items, { orderId: 7 })`.
   */
  client<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    params?: Readonly<Record<string, PathParamValue>>,
  ): ResourceClient<TDef>;
  /**
   * Acts as a user with exactly `permissions`, provisioned through the config's `access` once
   * per worker for each permission set and removed when the worker finishes.
   *
   * @example
   * const viewer = await test.as(["products.view"]);
   * await viewer.client(products).create(body, { expect: 403 });
   *
   * @example
   * // Two users with the same permissions, to test what each sees of the other's.
   * const ada = await test.as(["notes.view", "notes.add"], { user: "ada" });
   * const ben = await test.as(["notes.view", "notes.add"], { user: "ben" });
   */
  as(permissions: readonly PermissionName[], options?: ActOptions): Promise<Actor>;
  /** Acts as a fixed account from `access.personas`: `await test.as("viewer")`. */
  as(persona: string): Promise<Actor>;
  /**
   * Signs in with credentials through `access.login`, e.g. to check a changed password:
   * `await test.as({ email: member.email, password: "N3w-passw0rd!" })`. A rejected sign-in
   * fails on the first request.
   */
  as(credentials: Credentials): Promise<Actor>;
  /** Calls an action with the default credentials; what it creates is not tracked. */
  readonly call: CallAction;
  /**
   * A valid body for a schema from the config's `data`, seeded like a create payload: an
   * action's body, say. Throws, saying what to do, when the config has no `data`.
   */
  generate(schema: StandardSchemaV1, name: string): Promise<Record<string, unknown>>;
  /** Every permission `access.permissions` lists, read once per worker. */
  allPermissions(): Promise<readonly string[]>;
  /** Registers custom cleanup, e.g. for a record created with a raw request. */
  cleanup(entry: CleanupEntry): void;
  /** Existing records this test's dependencies picked, for failure reports. */
  readonly picks: readonly DependencyPick[];
  /** Payloads the config's `data` generated for this test, for failure reports. */
  readonly generated: readonly GeneratedData[];
  /**
   * What replays this test's random choices, or `""` when it made none. Runner adapters add it
   * to a failed test's report:
   *
   * ```
   * Replay with SPECTARUM_SEED=81723:
   *   - products: generated
   *   - products.categoryId: picked categories 12 (3 of 40), seed 81723
   * ```
   */
  describeReplay(): string;
  /** Deletes what the test created, newest first. Safe to call more than once. */
  close(): Promise<CleanupReport>;
}

/**
 * One per worker. Holds the run context and the worker's clients; hands each test its own
 * scope, and on `close()` cleans up the worker's records and anything a crashed test left.
 *
 * @example
 * const session = createSession(config, { products, categories });
 * const test = session.test();
 * const created = await test.api.products.create({ name: test.run.unique("lamp") }, { expect: 201 });
 * const report = await test.close(); // DELETE /products/:id
 */
export class Session<TResources extends Resources> {
  /** The run this worker belongs to. */
  readonly run: RunContext;
  /** How long each operation's requests took, for a p50/p95 summary: `session.latency.summary()`. */
  readonly latency = new LatencyRecorder();
  /** Worker-scoped client: what it creates is shared and cleaned up at `close()`. */
  readonly api: TypedClient<TResources>;
  readonly #config: ResolvedConfig;
  readonly #resources: TResources;
  readonly #options: SessionOptions;
  readonly #ledger: CleanupLedger;
  readonly #factory: RecordFactory;
  readonly #names: ReadonlyMap<Resource, string>;
  readonly #open = new Set<TestScope<TResources>>();
  readonly #users = new Map<string, Promise<AuthStrategy>>();
  #everything: Promise<readonly string[]> | undefined;
  #closed = false;
  #tests = 0;

  constructor(config: ResolvedConfig, resources: TResources, options: SessionOptions = {}) {
    this.#config = options.tokens ? Object.freeze({ ...config, tokens: options.tokens }) : config;
    this.#resources = resources;
    this.#options = options;
    this.run = options.run ?? createRunContext();
    this.#names = new Map(Object.entries(resources).map(([key, resource]) => [resource, key]));
    this.#ledger = this.#newLedger();
    this.api = this.#client(this.#ledger);
    this.#factory = this.#recordFactory(this.#ledger, undefined, {
      seed: `${this.run.seed}/worker`,
    });
  }

  /** A ledger for a scope: one that keeps everything when the config says `cleanup: false`. */
  #newLedger(): CleanupLedger {
    return new CleanupLedger({
      keep: this.#config.cleanup === false,
      ...(this.#config.cleanupConcurrency && { concurrency: this.#config.cleanupConcurrency }),
    });
  }

  /** The resolved configuration, including the redactor for secrets. */
  get config(): ResolvedConfig {
    return this.#config;
  }

  /** Creates a worker-scoped record (and its dependencies), deleted at `close()`. */
  create<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Overrides<TDef>,
  ): Promise<ItemOf<TDef>> {
    this.#assertOpen();
    return this.#factory.create(resource, overrides);
  }

  /**
   * A new test scope. Close it when the test ends; `session.close()` sweeps any left open.
   * Pass the test's `id` so its generated data is the same on every run of the same seed.
   */
  test(options: TestOptions = {}): TestScope<TResources> {
    this.#assertOpen();
    const ledger = this.#newLedger();
    const seed = `${this.run.seed}/${options.id ?? `test-${++this.#tests}`}`;
    const headers: Record<string, string | Secret> = {};
    const addHeaders = (more: Readonly<Record<string, string | Secret | undefined>>) => {
      for (const [name, value] of Object.entries(more)) {
        const key = name.toLowerCase();
        if (!HEADER_NAME.test(key)) throw new TypeError(`"${name}" is not a valid header name.`);
        if (value === undefined) delete headers[key];
        else if (typeof value === "string" || isSecret(value)) {
          if (isSecret(value)) this.#config.redactor.add(value);
          headers[key] = value;
        } else throw new TypeError(`The "${name}" header must be a string or a secret.`);
      }
    };
    addHeaders(options.headers ?? {});
    const factory = this.#recordFactory(ledger, this.#factory, { seed, headers });
    let closing: Promise<CleanupReport> | undefined;
    const scope: TestScope<TResources> = {
      api: this.#client(ledger, headers),
      headers: addHeaders,
      run: this.run,
      create: (resource, overrides) => factory.create(resource, overrides),
      build: (resource, overrides, options) => factory.build(resource, overrides, options),
      existing: (resource, options) => factory.existing(resource, options),
      find: (resource, where, options) => factory.find(resource, where, options),
      client: (resource, params) => factory.clientFor(resource, params),
      as: async (who: readonly string[] | string | Credentials, options: ActOptions = {}) => {
        const access = this.#access();
        if (options.user !== undefined && !Array.isArray(who)) {
          throw new TypeError(
            "as(…, { user }) tells provisioned users apart, so it goes with a list of permissions.",
          );
        }
        const { platform: home, auth } =
          typeof who === "string"
            ? this.#persona(who)
            : {
                platform: access.platform,
                auth: Array.isArray(who)
                  ? await this.userWith(who as readonly string[], options.user)
                  : this.signIn(who as Credentials),
              };
        const actor = this.#recordFactory(ledger, this.#factory, {
          seed: `${seed}/as`,
          auth: { [home]: auth },
          headers,
          cleanupWith: (platform) => this.api.platform(platform),
        });
        return {
          platform: home,
          permissions: Array.isArray(who) ? permissionSet(who as readonly string[]) : [],
          ...(typeof who === "string" && { persona: who }),
          client: (resource, params) => actor.clientFor(resource, params),
          http: (platform = home) => actor.http(platform),
          call: ((action, input, options) => actor.call(action, input, options)) as CallAction,
          signsIn: async () => {
            try {
              await actor.http(home).authHeaders();
              return true;
            } catch (error) {
              if (error instanceof AuthError) return false;
              throw error;
            }
          },
        };
      },
      call: ((action, input, options) => factory.call(action, input, options)) as CallAction,
      generate: (schema, name) => factory.generate(schema, name),
      allPermissions: () => this.allPermissions(),
      get picks() {
        return factory.picks;
      },
      get generated() {
        return factory.generated;
      },
      describeReplay: () => describeReplay(this.run.seed, factory.generated, factory.picks),
      cleanup: (entry) => ledger.add(entry),
      close: () => {
        closing ??= ledger.flush().finally(() => this.#open.delete(scope));
        return closing;
      },
    };
    this.#open.add(scope);
    return scope;
  }

  /** Registers custom worker-scoped cleanup. */
  cleanup(entry: CleanupEntry): void {
    this.#assertOpen();
    this.#ledger.add(entry);
  }

  /**
   * Closes tests still open (newest first), then cleans up the worker's own records, and
   * reports everything. Safe to call more than once; later calls report nothing new.
   */
  async close(): Promise<CleanupReport> {
    if (this.#closed) return new CleanupReport([]);
    this.#closed = true;
    const reports: CleanupReport[] = [];
    for (const scope of [...this.#open].reverse()) reports.push(await scope.close());
    reports.push(await this.#ledger.flush());
    return CleanupReport.merge(reports);
  }

  /** The credentials of a persona from `access.personas`. */
  persona(name: string): AuthStrategy {
    return this.#persona(name).auth;
  }

  #persona(name: string) {
    const { personas = {}, platform } = this.#access();
    const persona = personas[name];
    if (!persona) {
      const known = Object.keys(personas);
      throw new Error(
        `Unknown persona "${name}". ${known.length > 0 ? `Configured: ${known.join(", ")}.` : "Add it to `access.personas` in the config."}`,
      );
    }
    return personaOn(persona, platform);
  }

  /** Credentials signed in through `access.login`. */
  signIn(credentials: Credentials): AuthStrategy {
    const { login } = this.#access();
    if (!login) {
      throw new Error(
        'Signing in with credentials needs `access.login` in the config: how a user signs in, e.g. `login: (credentials) => auth.login({ path: "/auth/login", credentials })`.',
      );
    }
    if (typeof credentials !== "object" || credentials === null) {
      throw new TypeError(
        "as(credentials): give what `access.login` takes, e.g. { email, password }.",
      );
    }
    return login(credentials);
  }

  /** Every permission `access.permissions` lists, read once per worker. */
  allPermissions(): Promise<readonly string[]> {
    const access = this.#provisioning();
    this.#everything ??= (async () =>
      permissionSet(
        typeof access.permissions === "function"
          ? await access.permissions({ http: this.api.platform(access.platform) })
          : access.permissions,
      ))();
    this.#everything.catch(() => {
      this.#everything = undefined;
    });
    return this.#everything;
  }

  /**
   * Credentials of a user with exactly `permissions`. Provisioned once per worker for each
   * permission set, and for each `user` name with it; the records `provision` creates are deleted
   * at `close()`.
   */
  userWith(permissions: readonly string[], name = ""): Promise<AuthStrategy> {
    this.#assertOpen();
    const access = this.#provisioning();
    const set = permissionSet(permissions);
    const key = JSON.stringify([name, ...set]);
    let user = this.#users.get(key);
    if (!user) {
      user = (async () => {
        const credentials = await access.provision({
          permissions: set,
          create: (resource, overrides) => this.#factory.create(resource, overrides),
          unique: (label) => this.run.unique(label),
          http: this.api.platform(access.platform),
        });
        return access.login(credentials);
      })();
      // A failed provision is retried by the next test instead of failing them all.
      user.catch(() => this.#users.delete(key));
      this.#users.set(key, user);
    }
    return user;
  }

  #access(): AccessDefinition {
    const { access } = this.#config;
    if (!access) {
      throw new Error(
        "Permission tests need `access` in the config: how to provision users with exact permissions. See `defineAccess`.",
      );
    }
    return access;
  }

  /** The access definition, with what provisioning needs. */
  #provisioning(): Required<Pick<AccessDefinition, "permissions" | "provision" | "login">> &
    AccessDefinition {
    const access = this.#access();
    const { permissions, provision, login } = access;
    if (!permissions || !provision || !login) {
      throw new Error(
        "This config's `access` has only `personas`, so users with exact permissions cannot be provisioned. Add `permissions`, `provision` and `login`, or test with personas.",
      );
    }
    return { ...access, permissions, provision, login };
  }

  #client(
    ledger: CleanupLedger,
    headers?: Readonly<Record<string, string | Secret>>,
  ): TypedClient<TResources> {
    return createClient(this.#config, this.#resources, {
      ledger,
      latency: this.latency,
      ...(headers && { headers }),
      ...(this.#options.transport && { transport: this.#options.transport }),
      ...(this.#options.validate !== undefined && { validate: this.#options.validate }),
    });
  }

  #recordFactory(
    ledger: CleanupLedger,
    worker: RecordFactory | undefined,
    acting: Pick<FactoryOptions, "auth" | "cleanupWith" | "seed" | "headers">,
  ): RecordFactory {
    return new RecordFactory({
      ...acting,
      config: this.#config,
      transport: this.#options.transport,
      validate: this.#options.validate,
      ledger,
      latency: this.latency,
      run: this.run,
      names: this.#names,
      ...(worker && { worker }),
    });
  }

  #assertOpen(): void {
    if (this.#closed) throw new Error("This session is closed.");
  }
}

/** A worker's session: its run, shared records and users. Each test gets its own scope from `test()`. */
export function createSession<const TResources extends Resources>(
  config: ResolvedConfig,
  resources: TResources,
  options?: SessionOptions,
): Session<TResources> {
  return new Session(config, resources, options);
}
